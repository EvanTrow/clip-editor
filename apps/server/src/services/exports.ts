import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { cropPixels, encoderKbps, type ExportJob, type ExportRequest } from '@clip-editor/shared';
import { ApiError } from '../http/errors.js';
import type { ClipEntry, ClipStore } from './clips.js';
import { exportArgs, type Target } from './encode-args.js';
import type { Encoders } from './encoders.js';
import type { EventBus } from './events.js';
import { audioStreams, follow, reason, videoStream, type Tools } from './ffmpeg.js';
import { createLogger } from './logger.js';

const log = createLogger('exports');
/** Finished and failed exports that are remembered. */
const KEEP = 100;

interface Live {
	job: ExportJob;
	request: ExportRequest;
	entry: ClipEntry;
	file: string;
	abort: AbortController;
	done: Promise<void>;
}

/** Runs exports one at a time. */
export class Exporter {
	private readonly jobs = new Map<string, Live>();
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly deps: { clips: ClipStore; tools: Tools; encoders: Encoders; bus: EventBus }) {}

	create(clipId: string, request: ExportRequest): ExportJob {
		const entry = this.deps.clips.get(clipId);
		if (entry.clip.state !== 'ready' || !entry.probe) throw new ApiError(409, 'This clip isn’t ready yet');
		const { duration, tracks, name } = entry.clip;
		if (request.start >= duration) throw new ApiError(400, 'The clip ends before that');
		if (request.tracks.some((t) => !tracks[t])) throw new ApiError(400, 'This clip doesn’t have that audio track');
		const id = randomUUID();
		const job: ExportJob = {
			id,
			clipId,
			fileName: `${path.parse(name).name} - edited.${request.format}`,
			state: 'queued',
			percent: 0,
			fps: null,
			size: 0,
			encoder: '',
			note: null,
			error: null,
			downloaded: false,
		};
		const live: Live = {
			job,
			request: { ...request, end: Math.min(request.end, duration) },
			entry,
			file: path.join(entry.folder, `export-${id}.${request.format}`),
			abort: new AbortController(),
			done: Promise.resolve(),
		};
		this.jobs.set(id, live);
		for (const [old, { job: o }] of this.jobs)
			if (this.jobs.size > KEEP && o.state !== 'queued' && o.state !== 'running' && o.downloaded) this.jobs.delete(old);
		entry.busy++;
		live.done = this.queue = this.queue.then(() => this.work(live)).finally(() => entry.busy--);
		// Closing the clip stops its exports, and waits for them to let go of its files.
		entry.abort.signal.addEventListener('abort', () => live.abort.abort(), { once: true });
		entry.work = Promise.all([entry.work, live.done]);
		return job;
	}

	get(id: string): Live {
		const live = this.jobs.get(id);
		if (!live) throw new ApiError(404, 'That export isn’t there any more');
		return live;
	}

	/** The exports of a clip that someone reloading the page should see. */
	forClip = (clipId: string) => [...this.jobs.values()].filter((l) => l.job.clipId === clipId).map((l) => l.job);

	/** Stops an export, or drops a finished one. */
	async cancel(id: string): Promise<ExportJob> {
		const live = this.get(id);
		live.abort.abort();
		if (live.job.state === 'queued' || live.job.state === 'running') {
			live.job.state = 'cancelled';
			this.changed(live);
		}
		if (live.job.state === 'done') {
			live.job.downloaded = true;
			this.changed(live);
		}
		await this.removeFile(live);
		return live.job;
	}

	/** Someone has the whole file now, so the server's copy goes. */
	async downloaded(id: string): Promise<void> {
		const live = this.get(id);
		live.job.downloaded = true;
		this.changed(live);
		await this.removeFile(live);
	}

	async stop(): Promise<void> {
		for (const live of this.jobs.values()) live.abort.abort();
		await this.queue.catch(() => undefined);
	}

	private changed(live: Live) {
		this.deps.bus.publish({ type: 'export', job: live.job });
	}

	private async removeFile(live: Live) {
		await rm(live.file, { force: true, maxRetries: 5, retryDelay: 200 }).catch((err: unknown) => log.warn('Couldn’t delete an export:', reason(err)));
	}

	private async work(live: Live): Promise<void> {
		const { job } = live;
		const { signal } = live.abort;
		if (signal.aborted) {
			job.state = 'cancelled';
			return this.changed(live);
		}
		job.state = 'running';
		try {
			await this.encode(live);
			signal.throwIfAborted();
			job.size = (await stat(live.file)).size;
			job.state = 'done';
			job.percent = 100;
			log.log(`Exported ${job.fileName}: ${(job.size / 1e6).toFixed(1)} MB with ${job.encoder}.`);
		} catch (err) {
			await this.removeFile(live);
			if (signal.aborted) job.state = 'cancelled';
			else {
				job.state = 'error';
				job.error = reason(err);
				log.warn(`Exporting ${job.fileName} failed:`, err instanceof Error ? err.message : err);
			}
		}
		job.fps = null;
		this.changed(live);
	}

	private async encode(live: Live): Promise<void> {
		const { job, request, entry } = live;
		const video = videoStream(entry.probe!)!;
		const source = { width: entry.clip.video!.width, height: entry.clip.video!.height };
		const crop = request.crop && cropPixels(request.crop, source);
		const length = request.end - request.start;
		const streams = audioStreams(entry.probe!);
		const tracks = [...new Set(request.tracks)].sort((a, b) => a - b).map((t) => streams[t]!);

		const attempt = (target: Target) =>
			follow(
				this.deps.tools.ffmpeg,
				exportArgs({
					...{ file: entry.source, out: live.file, target, video, tracks, crop, start: request.start, end: request.end },
					...{ format: request.format, codec: request.codec, kbps: encoderKbps(request.videoKbps, request.rateMode), webp: request.webp },
				}),
				({ seconds, size, fps }) => {
					// An animated WebP is only written at the very end, so there's nothing to go by until then.
					job.percent = seconds > 0 ? Math.min(99, (seconds / length) * 100) : request.format === 'webp' ? null : 0;
					job.size = size;
					job.fps = fps;
					if (job.state === 'running') this.changed(live);
				},
				live.abort.signal
			);

		if (request.format === 'webp') {
			job.encoder = 'CPU (libwebp)';
			this.changed(live);
			return attempt({ api: 'cpu' });
		}
		const picked = await this.deps.encoders.pick(request.codec, crop ?? source, entry.clip.video!.bitDepth);
		job.encoder = picked.label;
		this.changed(live);
		try {
			await attempt(picked.target);
		} catch (err) {
			if (live.abort.signal.aborted || !picked.hardware) throw err;
			log.warn(`${picked.label} gave up, so the CPU takes over: ${reason(err)}`);
			job.encoder = this.deps.encoders.cpu(request.codec, null).label;
			job.note = `The graphics card gave up (${reason(err)}), so the CPU took over`;
			this.changed(live);
			await attempt({ api: 'cpu' });
		}
	}
}
