import { randomUUID } from 'node:crypto';
import { open, mkdir, readdir, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { Clip, CreateClip, Waveform } from '@clip-editor/shared';
import { ApiError } from '../http/errors.js';
import { previewArgs, previewSize, trackArgs, type Target } from './encode-args.js';
import type { Encoders } from './encoders.js';
import type { EventBus } from './events.js';
import { audioStreams, bitDepth, follow, fps, pictureSize, probeArgs, reason, run, videoStream, type Probe, type Tools } from './ffmpeg.js';
import { createLogger } from './logger.js';
import { findMixes } from './mixes.js';
import { WAVE_RATE, waveform } from './waveform.js';

const log = createLogger('clips');

/** A clip nobody has touched for this long is dropped. */
const IDLE_MS = 24 * 60 * 60_000;
const SWEEP_MS = 60 * 60_000;
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

export interface ClipEntry {
	clip: Clip;
	/** Everything made for this clip. The only place anything is ever deleted from. */
	folder: string;
	/** The recording: in `folder` when it was uploaded, wherever it already was when opened from disk. */
	source: string;
	probe: Probe | null;
	waves: Map<number, Waveform>;
	abort: AbortController;
	/** What's still running on it. */
	work: Promise<unknown>;
	/** A piece is being written. */
	receiving: boolean;
	/** Exports in progress keep a clip from being dropped for being idle. */
	busy: number;
	usedAt: number;
}

export class ClipStore {
	private readonly clips = new Map<string, ClipEntry>();
	private timer: NodeJS.Timeout | null = null;

	constructor(private readonly deps: { workDir: string; tools: Tools; encoders: Encoders; bus: EventBus }) {}

	/** Clears what an earlier run left behind. Only folders with names this class gives are touched. */
	async start(): Promise<void> {
		await mkdir(this.deps.workDir, { recursive: true });
		for (const entry of await readdir(this.deps.workDir, { withFileTypes: true }))
			if (entry.isDirectory() && UUID.test(entry.name)) await this.deleteFolder(path.join(this.deps.workDir, entry.name));
		this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
		this.timer.unref();
	}

	async stop(): Promise<void> {
		if (this.timer) clearInterval(this.timer);
		await Promise.all([...this.clips.keys()].map((id) => this.remove(id)));
	}

	get(id: string): ClipEntry {
		const entry = this.clips.get(id);
		if (!entry) throw new ApiError(404, 'That clip isn’t open any more');
		entry.usedAt = Date.now();
		return entry;
	}

	/** Makes room for an upload. */
	async create({ name, size }: CreateClip): Promise<Clip> {
		const disk = await statfs(this.deps.workDir).catch(() => null);
		// The recording, plus its preview and an export.
		if (disk && disk.bavail * disk.bsize < size * 1.2) throw new ApiError(507, 'There isn’t enough free disk space on the server for this clip');
		const entry = await this.add(name, size, null);
		await (await open(entry.source, 'w')).close();
		return entry.clip;
	}

	/** Opens a recording that's already on this computer. */
	async openLocal(file: string): Promise<string> {
		const info = await stat(file).catch(() => null);
		if (!info?.isFile()) throw new Error('That file can’t be opened');
		const entry = await this.add(path.basename(file), info.size, path.resolve(file));
		entry.clip.received = info.size;
		this.process(entry);
		return entry.clip.id;
	}

	/** Writes one piece of an upload. Pieces come in order; a client that lost track is told where to carry on. */
	async receive(id: string, offset: number, body: ReadableStream<Uint8Array> | null): Promise<Clip> {
		const entry = this.get(id);
		const { clip } = entry;
		if (clip.state !== 'uploading') throw new ApiError(409, 'This clip is already complete', { received: clip.received });
		if (entry.receiving || offset !== clip.received) throw new ApiError(409, 'That isn’t the next piece', { received: clip.received });
		entry.receiving = true;
		const file = await open(entry.source, 'r+');
		try {
			for await (const chunk of body ?? []) {
				if (entry.abort.signal.aborted) throw new ApiError(410, 'This clip was closed');
				if (clip.received + chunk.length > clip.size) throw new ApiError(400, 'That’s more than the clip’s size');
				await file.write(chunk, 0, chunk.length, clip.received);
				// Counted as it's written, so a piece that was cut off carries on from there.
				clip.received += chunk.length;
				entry.usedAt = Date.now();
			}
		} finally {
			await file.close();
			entry.receiving = false;
		}
		if (clip.received === clip.size) this.process(entry);
		return clip;
	}

	/** Closes a clip and deletes what was made for it. A recording opened from disk stays where it is. */
	async remove(id: string): Promise<void> {
		const entry = this.clips.get(id);
		if (!entry) return;
		this.clips.delete(id);
		entry.abort.abort();
		await entry.work.catch(() => undefined);
		await this.deleteFolder(entry.folder);
	}

	previewFile = (entry: ClipEntry) => path.join(entry.folder, 'preview.mp4');
	trackFile = (entry: ClipEntry, index: number) => path.join(entry.folder, `track-${index}.m4a`);

	/** Drops clips nobody is using. */
	async sweep(now = Date.now()): Promise<void> {
		for (const [id, entry] of this.clips) if (!entry.busy && now - entry.usedAt > IDLE_MS) await this.remove(id);
	}

	private async add(name: string, size: number, original: string | null): Promise<ClipEntry> {
		const id = randomUUID();
		const folder = path.join(this.deps.workDir, id);
		await mkdir(folder, { recursive: true });
		const clip: Clip = {
			id,
			name,
			size,
			received: 0,
			state: 'uploading',
			error: null,
			duration: 0,
			video: null,
			tracks: [],
			tracksCompared: false,
			preview: { state: 'waiting', percent: 0 },
		};
		const entry: ClipEntry = {
			clip,
			folder,
			source: original ?? path.join(folder, 'source'),
			probe: null,
			waves: new Map(),
			abort: new AbortController(),
			work: Promise.resolve(),
			receiving: false,
			busy: 0,
			usedAt: Date.now(),
		};
		this.clips.set(id, entry);
		return entry;
	}

	private changed(entry: ClipEntry) {
		if (!entry.abort.signal.aborted) this.deps.bus.publish({ type: 'clip', clip: entry.clip });
	}

	private process(entry: ClipEntry) {
		entry.clip.state = 'reading';
		this.changed(entry);
		entry.work = this.read(entry).catch((err: unknown) => {
			if (entry.abort.signal.aborted) return;
			log.warn(`Couldn’t read ${entry.clip.name}: ${reason(err)}`);
			entry.clip.state = 'error';
			entry.clip.error = err instanceof ApiError ? err.message : 'This file can’t be read as a video';
			this.changed(entry);
		});
	}

	private async read(entry: ClipEntry): Promise<void> {
		const { clip } = entry;
		const { signal } = entry.abort;
		const probe = JSON.parse((await run(this.deps.tools.ffprobe, probeArgs(entry.source), { signal })).toString('utf8')) as Probe;
		const video = videoStream(probe);
		const duration = Number(probe.format.duration ?? video?.duration);
		if (!video?.width || !video.height || !(duration > 0)) throw new ApiError(400, 'There’s no video in this file');
		entry.probe = probe;
		clip.duration = duration;
		clip.video = {
			...pictureSize(video),
			fps: fps(video),
			codec: video.codec_name ?? '',
			bitDepth: bitDepth(video.pix_fmt),
			kbps: Number(video.bit_rate ?? probe.format.bit_rate) / 1000 || null,
		};
		clip.tracks = audioStreams(probe).map((s, index) => ({ index, title: trackTitle(s.tags), channels: s.channels ?? 2, ready: false, mixOf: null }));
		clip.state = 'ready';
		this.changed(entry);
		await Promise.all([this.makePreview(entry), this.readTracks(entry)]);
	}

	private async readTracks(entry: ClipEntry): Promise<void> {
		const { clip } = entry;
		const sound = new Map<number, Int16Array>();
		await Promise.all(
			audioStreams(entry.probe!).map(async (stream, index) => {
				try {
					const args = trackArgs(entry.source, stream, this.trackFile(entry, index), WAVE_RATE);
					const pcm = await run(this.deps.tools.ffmpeg, args, { signal: entry.abort.signal, timeoutMs: 30 * 60_000 });
					entry.waves.set(index, waveform(pcm));
					// Copied, since a Buffer may start at an odd address.
					if (clip.tracks.length > 1) sound.set(index, new Int16Array(new Uint8Array(pcm.subarray(0, pcm.length & ~1)).buffer));
					clip.tracks[index]!.ready = true;
					this.changed(entry);
				} catch (err) {
					if (!entry.abort.signal.aborted) log.warn(`Couldn’t read audio track ${index + 1} of ${clip.name}: ${reason(err)}`);
				}
			})
		);
		try {
			const indexes = [...sound.keys()].sort((a, b) => a - b);
			const mixes = await findMixes(
				indexes.map((i) => sound.get(i)!),
				entry.abort.signal
			);
			for (const { track, of } of mixes) {
				clip.tracks[indexes[track]!]!.mixOf = of.map((i) => indexes[i]!);
				log.log(`Track ${indexes[track]! + 1} of ${clip.name} is a mix of ${of.map((i) => indexes[i]! + 1).join(' and ')}.`);
			}
		} catch (err) {
			if (!entry.abort.signal.aborted) log.warn(`Couldn’t compare the tracks of ${clip.name}: ${reason(err)}`);
		}
		clip.tracksCompared = true;
		this.changed(entry);
	}

	private async makePreview(entry: ClipEntry): Promise<void> {
		const { preview, video, duration } = entry.clip;
		const size = { width: video!.width, height: video!.height };
		preview.state = 'working';
		const attempt = (target: Target) =>
			follow(
				this.deps.tools.ffmpeg,
				previewArgs({ file: entry.source, out: this.previewFile(entry), target, video: videoStream(entry.probe!)!, size }),
				({ seconds }) => {
					preview.percent = Math.min(99, Math.round((seconds / duration) * 100));
					this.changed(entry);
				},
				entry.abort.signal
			);
		try {
			const picked = await this.deps.encoders.pick('h264', previewSize(size), 8);
			await attempt(picked.target).catch(async (err: unknown) => {
				if (entry.abort.signal.aborted || !picked.hardware) throw err;
				log.warn(`The preview didn’t work on the graphics card, so the CPU makes it: ${reason(err)}`);
				await attempt({ api: 'cpu' });
			});
			entry.clip.preview = { state: 'ready', percent: 100 };
		} catch (err) {
			if (entry.abort.signal.aborted) return;
			log.warn(`Couldn’t make a preview of ${entry.clip.name}: ${reason(err)}`);
			entry.clip.preview = { state: 'error', percent: 0 };
		}
		this.changed(entry);
	}

	private async deleteFolder(folder: string) {
		await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((err: unknown) =>
			log.warn(`Couldn’t delete ${folder}:`, reason(err))
		);
	}
}

/** A track's own name. "SoundHandler" and the like are what programs fill in when there's none. */
export function trackTitle(tags: Record<string, string> = {}): string | null {
	const name = (tags.title ?? tags.name ?? tags.handler_name ?? '').trim();
	return name && !/handler/i.test(name) ? name : null;
}
