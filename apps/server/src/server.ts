import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ClipStore } from './services/clips.js';
import { Encoders, type HwChoice } from './services/encoders.js';
import { EventBus } from './services/events.js';
import { Exporter } from './services/exports.js';
import { findFfmpeg } from './services/ffmpeg.js';
import { SettingsStore } from './services/settings-store.js';

export interface ServerOptions {
	/** 0 picks a free one. */
	port: number;
	/** The address to listen on. Every one when left out. */
	host?: string;
	dataDir: string;
	ffmpegPath?: string;
	hwaccel?: HwChoice;
	webRoot?: string;
	/** Only answer requests with this in the `clip_editor_token` cookie. The Windows app uses it to keep other programs out. */
	token?: string;
}
export interface RunningServer {
	port: number;
	/** Opens a recording that's already on this computer, without copying it. Not reachable over HTTP. */
	openLocal: (file: string) => Promise<string>;
	stop: () => Promise<void>;
}

/** Starts the whole app. Docker, development and the Windows app all come through here. */
export async function startServer(o: ServerOptions): Promise<RunningServer> {
	const tools = findFfmpeg(o.ffmpegPath);
	const bus = new EventBus();
	const settings = new SettingsStore(path.join(o.dataDir, 'settings.json'));
	const encoders = new Encoders(tools.ffmpeg, o.hwaccel ?? 'auto');
	const clips = new ClipStore({ workDir: path.join(o.dataDir, 'work'), tools, encoders, bus });
	const exporter = new Exporter({ clips, tools, encoders, bus });
	await clips.start();
	// Found in the background; whatever needs an encoder waits for it.
	void encoders.ready();

	const app = createApp({ settings, encoders, clips, exporter, bus, webRoot: o.webRoot, token: o.token });
	const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve, reject) => {
		const s = serve({ fetch: app.fetch, port: o.port, hostname: o.host }, (info) => resolve({ server: s, port: info.port }));
		s.once('error', reject);
	});
	return {
		port,
		openLocal: (file) => clips.openLocal(file),
		async stop() {
			// Open event streams would keep it from closing.
			if ('closeAllConnections' in server) server.closeAllConnections();
			server.close();
			await exporter.stop();
			await clips.stop();
		},
	};
}
