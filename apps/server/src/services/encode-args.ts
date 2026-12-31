import { audioCodec, AUDIO_KBPS, type Codec, type Format, type PixelCrop, type Size } from '@clip-editor/shared';
import { bitDepth, fps, PROGRESS, QUIET, SAFE_INPUT, type ProbeStream } from './ffmpeg.js';

/** Ways to reach an encoder. */
export type Api = 'nvenc' | 'qsv' | 'vaapi' | 'amf' | 'cpu';
export interface Target {
	api: Api;
	/** The Intel or AMD card on Linux, such as /dev/dri/renderD128. */
	device?: string;
	platform?: NodeJS.Platform;
}

const CPU_ENCODERS: Record<Codec, string> = { h264: 'libx264', h265: 'libx265', h266: 'libvvenc', av1: 'libsvtav1' };
const HARDWARE_NAMES: Record<Codec, string | null> = { h264: 'h264', h265: 'hevc', h266: null, av1: 'av1' };

/** FFmpeg's name for an encoder. Null: there's none (no card encodes H.266 in FFmpeg). */
export function encoderName(codec: Codec, api: Api): string | null {
	if (api === 'cpu') return CPU_ENCODERS[codec];
	const name = HARDWARE_NAMES[codec];
	return name && `${name}_${api}`;
}

/** Opens the graphics card. On Linux, QSV sits on top of VAAPI, so the card can be chosen. */
function deviceArgs({ api, device, platform = process.platform }: Target): string[] {
	if (api === 'vaapi') return ['-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va'];
	if (api !== 'qsv') return [];
	return platform === 'win32' ? ['-init_hw_device', 'qsv=qs:hw'] : ['-init_hw_device', `vaapi=va:${device}`, '-init_hw_device', 'qsv=qs@va'];
}

/** Lets the card read the original too. FFmpeg uses the CPU by itself for codecs the card can't read. */
function decodeArgs({ api, platform = process.platform }: Target): string[] {
	if (api === 'nvenc') return ['-hwaccel', 'cuda'];
	if (api === 'cpu') return [];
	return platform === 'win32' ? ['-hwaccel', 'd3d11va'] : ['-hwaccel', 'vaapi', '-hwaccel_device', 'va'];
}

/** Ten bits stay ten bits, except in H.264, which hardly anything plays that way. The H.266 encoder only takes ten. */
const tenBit = (codec: Codec, source: number) => codec === 'h266' || (codec !== 'h264' && source > 8);

/** The pixels each encoder takes. */
function pixelFilter(api: Api, ten: boolean): string {
	if (api === 'cpu') return `format=${ten ? 'yuv420p10le' : 'yuv420p'}`;
	return `format=${ten ? 'p010le' : 'nv12'}${api === 'vaapi' ? ',hwupload' : ''}`;
}

/** Settings that land close to the bitrate asked for, since that's what the size estimate goes by. */
function encoderArgs(codec: Codec, api: Api, kbps: number, rate: number): string[] {
	const average = ['-c:v', encoderName(codec, api)!, '-b:v', `${kbps}k`];
	const tight = ['-maxrate', `${Math.round(kbps * 1.1)}k`, '-bufsize', `${kbps}k`];
	// A keyframe at least every four seconds, for skipping through the clip.
	const keyframes = ['-g', String(Math.round(rate * 4))];
	switch (api) {
		case 'nvenc':
			return [...average, ...tight, ...keyframes, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', '-rc-lookahead', '32'];
		case 'qsv':
			return [...average, ...tight, ...keyframes, '-preset', 'medium'];
		case 'vaapi':
			return [...average, ...tight, ...keyframes, '-rc_mode', 'VBR'];
		case 'amf':
			return [...average, ...tight, ...keyframes, '-usage', 'transcoding', '-quality', 'quality', '-rc', 'vbr_peak'];
		case 'cpu':
			if (codec === 'h264') return [...average, ...tight, ...keyframes, '-preset', 'fast'];
			if (codec === 'h265') return [...average, ...tight, ...keyframes, '-preset', 'fast', '-x265-params', 'log-level=error'];
			// These two refuse a peak together with an average.
			if (codec === 'h266') return [...average, ...keyframes, '-preset', 'faster'];
			return [...average, ...keyframes, '-preset', '8'];
	}
}

/** Encodes a moment of a test picture, to find out whether an encoder works here, at this size. */
export const encoderTestArgs = (codec: Codec, target: Target, size: Size, depth = 8) => [
	...[...QUIET, ...deviceArgs(target)],
	...['-f', 'lavfi', '-i', `testsrc2=s=${size.width}x${size.height}:r=30:d=0.15`, '-vf', pixelFilter(target.api, tenBit(codec, depth))],
	...[...encoderArgs(codec, target.api, 4000, 30), '-f', 'null', '-'],
];

/** The colours as the original has them, so nothing looks washed out. */
function colourArgs(video: ProbeStream): string[] {
	const known = (value: string | undefined): value is string => !!value && !['unknown', 'reserved', 'unspecified'].includes(value);
	return [
		...(known(video.color_primaries) ? ['-color_primaries', video.color_primaries] : []),
		...(known(video.color_transfer) ? ['-color_trc', video.color_transfer] : []),
		...(known(video.color_space) ? ['-colorspace', video.color_space] : []),
	];
}

/**
 * Mixes the chosen tracks into one stereo track, `[a]`. Each starts at the clip's start even when its first sound comes later.
 * They keep their own volume (amix would turn every one down), so loud moments can add up to too much: the limiter catches those.
 */
export function mixGraph(tracks: readonly ProbeStream[]): string {
	const line = 'aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo';
	const limiter = 'alimiter=limit=0.97:level=false:latency=true';
	if (tracks.length === 1) return `[0:${tracks[0]!.index}]${line}[a]`;
	const inputs = tracks.map((t, i) => `[0:${t.index}]${line}[a${i}]`);
	return `${inputs.join(';')};${tracks.map((_, i) => `[a${i}]`).join('')}amix=inputs=${tracks.length}:normalize=0:duration=longest,${limiter}[a]`;
}

export interface ExportRun {
	file: string;
	out: string;
	target: Target;
	video: ProbeStream;
	/** The audio streams to mix. */
	tracks: readonly ProbeStream[];
	start: number;
	end: number;
	crop: PixelCrop | null;
	format: Format;
	codec: Codec;
	kbps: number;
	webp: { quality: number; fps: number; width: number };
}

const MUXERS: Record<Format, string> = { mp4: 'mp4', mkv: 'matroska', mov: 'mov', webm: 'webm', webp: 'webp' };

/** Cuts, crops, mixes and encodes a clip. Reports progress on stdout. */
export function exportArgs(o: ExportRun): string[] {
	const crop = o.crop ? [`crop=${o.crop.width}:${o.crop.height}:${o.crop.x}:${o.crop.y}`] : [];
	const input = [...['-ss', o.start.toFixed(3), '-t', (o.end - o.start).toFixed(3)], ...[...SAFE_INPUT, '-i', `file:${o.file}`]];
	const clean = ['-map_metadata', '-1', '-map_chapters', '-1'];
	const output = ['-f', MUXERS[o.format], `file:${o.out}`];
	if (o.format === 'webp') {
		const filters = [...crop, `fps=${o.webp.fps}`, `scale='min(iw,${o.webp.width})':-2:flags=lanczos`, 'setsar=1'];
		return [
			...[...QUIET, '-y', ...PROGRESS, ...input, '-map', `0:${o.video.index}`, '-vf', filters.join(',')],
			...['-c:v', 'libwebp_anim', '-quality', String(o.webp.quality), '-loop', '0', ...clean, ...output],
		];
	}
	// Encoders need even sizes. A crop always is; the whole picture of an odd window recording isn't.
	const even = !o.crop && ((o.video.width ?? 0) % 2 || (o.video.height ?? 0) % 2) ? ['crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0'] : [];
	const filters = [...crop, ...even, 'setsar=1', pixelFilter(o.target.api, tenBit(o.codec, bitDepth(o.video.pix_fmt)))];
	const apple = o.format === 'mp4' || o.format === 'mov';
	return [
		...[...QUIET, '-y', ...PROGRESS, ...deviceArgs(o.target), ...decodeArgs(o.target), ...input],
		...(o.tracks.length ? ['-filter_complex', mixGraph(o.tracks)] : []),
		...['-map', `0:${o.video.index}`, '-vf', filters.join(','), ...encoderArgs(o.codec, o.target.api, o.kbps, fps(o.video)), ...colourArgs(o.video)],
		...(o.tracks.length ? ['-map', '[a]', '-c:a', audioCodec(o.format) === 'opus' ? 'libopus' : 'aac', '-b:a', `${AUDIO_KBPS}k`] : []),
		// Apple's players only take H.265 under this name.
		...(apple && o.codec === 'h265' ? ['-tag:v', 'hvc1'] : []),
		// The index goes first, so the file starts playing before all of it has loaded.
		...(apple ? ['-movflags', '+faststart'] : []),
		...[...clean, ...output],
	];
}

const PREVIEW_BOX = { width: 2560, height: 1440 };

/** The size of the preview: small enough to play and skip through easily. */
export function previewSize({ width, height }: Size): Size {
	const scale = Math.min(1, PREVIEW_BOX.width / width, PREVIEW_BOX.height / height);
	const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
	return { width: even(width), height: even(height) };
}

/** Makes the light copy the editor plays: H.264, which every browser takes, with a keyframe every quarter second. */
export function previewArgs(o: { file: string; out: string; target: Target; video: ProbeStream; size: Size }): string[] {
	const out = previewSize(o.size);
	const speed: Record<Api, string[]> = {
		nvenc: ['-preset', 'p2', '-rc', 'vbr', '-cq', '24'],
		qsv: ['-preset', 'veryfast'],
		vaapi: ['-rc_mode', 'VBR'],
		amf: ['-usage', 'transcoding', '-quality', 'speed', '-rc', 'vbr_peak'],
		cpu: ['-preset', 'veryfast'],
	};
	return [
		...[...QUIET, '-y', ...PROGRESS, ...deviceArgs(o.target), ...decodeArgs(o.target), ...SAFE_INPUT, '-i', `file:${o.file}`],
		...['-map', `0:${o.video.index}`, '-vf', `scale=${out.width}:${out.height}:flags=fast_bilinear,setsar=1,${pixelFilter(o.target.api, false)}`],
		...['-c:v', encoderName('h264', o.target.api)!, ...speed[o.target.api], '-b:v', '10M', '-maxrate', '16M', '-bufsize', '16M'],
		...['-g', String(Math.max(1, Math.round(fps(o.video) / 4))), ...colourArgs(o.video), '-movflags', '+faststart', '-f', 'mp4', `file:${o.out}`],
	];
}

/** One track as AAC for the browser, lined up with the start of the video, and as raw samples on stdout for its waveform. */
export const trackArgs = (file: string, stream: ProbeStream, out: string, sampleRate: number) => [
	...[...QUIET, '-y', ...SAFE_INPUT, '-i', `file:${file}`],
	...['-filter_complex', `[0:${stream.index}]aresample=48000:async=1:first_pts=0,asplit=2[play][draw]`],
	...['-map', '[play]', '-ac', '2', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-f', 'mp4', `file:${out}`],
	...['-map', '[draw]', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
];
