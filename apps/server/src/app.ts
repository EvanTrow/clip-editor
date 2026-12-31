import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { ApiErrorBody } from '@clip-editor/shared';
import { ApiError } from './http/errors.js';
import { serveWebApp } from './http/web-app.js';
import { clipRoutes } from './routes/clips.js';
import { eventRoutes } from './routes/events.js';
import { exportRoutes } from './routes/exports.js';
import { encoderRoutes, settingsRoutes } from './routes/settings.js';
import type { ClipStore } from './services/clips.js';
import type { Encoders } from './services/encoders.js';
import type { EventBus } from './services/events.js';
import type { Exporter } from './services/exports.js';
import { createLogger } from './services/logger.js';
import type { SettingsStore } from './services/settings-store.js';

const log = createLogger('server');

export interface AppDeps {
	settings: SettingsStore;
	encoders: Encoders;
	clips: ClipStore;
	exporter: Exporter;
	bus: EventBus;
	webRoot?: string;
	token?: string;
}

export function createApp(deps: AppDeps) {
	const app = new Hono();
	if (deps.token)
		app.use('*', async (c, next) => {
			if (getCookie(c as Context, 'clip_editor_token') !== deps.token) return c.text('Open this from the Clip Editor app', 403);
			await next();
		});

	const api = new Hono();
	// There's no sign-in, so at least keep other websites from using the server through someone's browser: they can't send this header.
	api.use('*', async (c, next) => {
		const safe = c.req.method === 'GET' || c.req.method === 'HEAD';
		if (!safe && c.req.header('x-requested-with') !== 'fetch') throw new ApiError(403, 'Missing X-Requested-With header');
		await next();
	});
	api.get('/health', (c) => c.json({ status: 'ok' }));
	api.route('/settings', settingsRoutes(deps.settings));
	api.route('/encoders', encoderRoutes(deps.encoders));
	api.route('/clips', clipRoutes(deps.clips, deps.exporter));
	api.route('/exports', exportRoutes(deps.exporter));
	api.route('/events', eventRoutes(deps.bus, deps.clips, deps.exporter));
	api.notFound((c) => c.json({ message: 'Not found' } satisfies ApiErrorBody, 404));
	app.route('/api', api);
	app.all('/api/*', (c) => c.json({ message: 'Not found' } satisfies ApiErrorBody, 404));
	if (deps.webRoot) app.use('*', serveWebApp(deps.webRoot));

	app.onError((err, c) => {
		if (err instanceof HTTPException)
			return c.json({ message: err.message, details: err instanceof ApiError ? err.details : undefined } satisfies ApiErrorBody, err.status);
		log.error(`${c.req.method} ${c.req.path} failed:`, err);
		return c.json({ message: 'Something went wrong on the server' } satisfies ApiErrorBody, 500);
	});
	return app;
}
