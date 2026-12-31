import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export interface Tools {
	ffmpeg: string;
	ffprobe: string;
}

/** The given FFmpeg, else `ffmpeg` on the PATH. ffprobe is expected next to it. */
export function findFfmpeg(configured?: string): Tools {
	if (!configured) return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
	return { ffmpeg: configured, ffprobe: path.join(path.dirname(configured), `ffprobe${path.extname(configured)}`) };
}

/**
 * FFmpeg goes by a file's contents, not its name: an uploaded ".mkv" could really be a playlist that makes it open other files or
 * addresses. Only real video containers, read from disk, are allowed.
 */
export const SAFE_INPUT = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'matroska,mov,avi,asf,mpegts,mpeg,flv,ogg'];
export const QUIET = ['-hide_banner', '-loglevel', 'error', '-nostdin'];

/** The parts of ffprobe's JSON that are used. */
export interface ProbeStream {
	index: number;
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	pix_fmt?: string;
	color_transfer?: string;
	color_primaries?: string;
	color_space?: string;
	avg_frame_rate?: string;
	bit_rate?: string;
	duration?: string;
	channels?: number;
	disposition?: Record<string, number>;
	tags?: Record<string, string>;
	side_data_list?: { rotation?: number }[];
}
export interface Probe {
	streams: ProbeStream[];
	format: { format_name?: string; duration?: string; bit_rate?: string };
}

export const probeArgs = (file: string) => ['-v', 'error', ...SAFE_INPUT, '-show_streams', '-show_format', '-of', 'json', `file:${file}`];

/** The main video stream: the first that isn't a cover picture. */
export const videoStream = (probe: Probe) => probe.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
export const audioStreams = (probe: Probe) => probe.streams.filter((s) => s.codec_type === 'audio');

export const bitDepth = (pixFmt = '') => (/12(le|be)/.test(pixFmt) ? 12 : /10(le|be)/.test(pixFmt) ? 10 : 8);

export const fps = (s: ProbeStream) => {
	const [num = 0, den = 1] = (s.avg_frame_rate ?? '').split('/').map(Number);
	const rate = num / den;
	return Number.isFinite(rate) && rate >= 1 && rate <= 1000 ? rate : 30;
};

/** The picture as FFmpeg's filters see it: turned the way a phone recorded it. */
export function pictureSize({ width = 0, height = 0, side_data_list }: ProbeStream) {
	const rotation = Math.abs(side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
	return rotation % 180 === 90 ? { width: height, height: width } : { width, height };
}

/** FFmpeg's first complaint is the cause; the rest follows from it. */
export const reason = (err: unknown) =>
	(err instanceof Error ? err.message : String(err))
		.split('\n')[0]!
		.replace(/^(\[[^\]]*\]\s*)+/, '')
		.trim()
		.slice(0, 300);

/** Runs a command, resolving with its output. Rejects with what it printed when it fails. */
export function run(bin: string, args: string[], { timeoutMs = 60_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const child = spawn(bin, args, { windowsHide: true, timeout: timeoutMs, killSignal: 'SIGKILL', signal, stdio: ['ignore', 'pipe', 'pipe'] });
		const out: Buffer[] = [];
		let err = '';
		child.stdout.on('data', (d: Buffer) => out.push(d));
		child.stderr.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(-4000)));
		child.on('error', reject);
		child.on('close', (code) => {
			if (code === 0) resolve(Buffer.concat(out));
			else reject(new Error(err.trim() || `${path.basename(bin)} ${code === null ? 'was stopped' : `exited with code ${code}`}`));
		});
	});
}
export type Run = typeof run;

export interface RunProgress {
	seconds: number;
	size: number;
	fps: number | null;
}

/** Reads the `key=value` lines of FFmpeg's `-progress`, calling `onProgress` at the end of each block. */
export function progressReader(onProgress: (progress: RunProgress) => void): (chunk: string) => void {
	let rest = '';
	const now: RunProgress = { seconds: 0, size: 0, fps: null };
	return (chunk) => {
		const lines = (rest + chunk).split(/\r?\n/);
		rest = lines.pop()!;
		for (const line of lines) {
			const at = line.indexOf('=');
			const [key, value] = [line.slice(0, at), line.slice(at + 1).trim()];
			// Values are "N/A" until the first frame is out.
			const number = Number.parseFloat(value);
			if (key === 'out_time_us' && number > now.seconds * 1e6) now.seconds = number / 1e6;
			else if (key === 'total_size' && number >= 0) now.size = number;
			else if (key === 'fps') now.fps = number > 0 ? number : null;
			else if (key === 'progress') onProgress({ ...now });
		}
	};
}

/** Put before the output of a run whose progress is followed. */
export const PROGRESS = ['-progress', 'pipe:1', '-stats_period', '0.5'];

/** Runs FFmpeg behind everything else on the computer, following its progress. Rejects with what it complained about. */
export function follow(ffmpeg: string, args: string[], onProgress: (progress: RunProgress) => void, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const child: ChildProcess = spawn(ffmpeg, args, { windowsHide: true, signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
		try {
			if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
		} catch {
			// Not allowed here: it runs at the normal priority.
		}
		const read = progressReader(onProgress);
		child.stdout!.on('data', (d: Buffer) => read(d.toString('utf8')));
		let errors = '';
		child.stderr!.on('data', (d: Buffer) => (errors = (errors + d.toString('utf8')).slice(-4000)));
		let failure: Error | null = null;
		child.on('error', (err) => {
			failure = err;
			// It never started, so there's no `close` to wait for.
			if (child.pid === undefined) reject(err);
		});
		// Only once it's really gone: its files can't be deleted on Windows before that.
		child.on('close', (code) => {
			if (failure) reject(failure);
			else if (code === 0) resolve();
			else reject(new Error(errors.trim() || `FFmpeg stopped (${code ?? 'killed'})`));
		});
	});
}
