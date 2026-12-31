import { z } from 'zod';
import { CODECS, codecProblem, FORMATS, type Codec } from './formats.js';
import { RectSchema, WebpSchema } from './settings.js';
import { MAX_VIDEO_KBPS, MIN_VIDEO_KBPS } from './size.js';

/** Uploads are sent in pieces of this size, which reverse proxies let through and which can be sent again on their own. */
export const UPLOAD_CHUNK = 16 * 1024 * 1024;
/** Points per track in a waveform, for each second of the clip. */
export interface Waveform {
	perSecond: number;
	/** The loudest sample around each point, 0–255, as base64. */
	peaks: string;
}

export const CreateClipSchema = z.object({ name: z.string().trim().min(1).max(500), size: z.number().int().positive() });
export type CreateClip = z.infer<typeof CreateClipSchema>;

export interface ClipVideo {
	width: number;
	height: number;
	fps: number;
	codec: string;
	bitDepth: number;
	kbps: number | null;
}
export interface ClipTrack {
	/** Counted from 0, among the audio tracks only. */
	index: number;
	/** The track's own name, when the recording has one. */
	title: string | null;
	channels: number;
	/** Its sound and waveform can be fetched. */
	ready: boolean;
	/** The tracks it's a mix of, when it has nothing of its own. Playing it with them would double their sound. */
	mixOf: number[] | null;
}
export interface Clip {
	id: string;
	name: string;
	size: number;
	received: number;
	state: 'uploading' | 'reading' | 'ready' | 'error';
	error: string | null;
	duration: number;
	video: ClipVideo | null;
	tracks: ClipTrack[];
	/** The tracks have been compared, so every `mixOf` is known. */
	tracksCompared: boolean;
	/** The light copy the editor plays. */
	preview: { state: 'waiting' | 'working' | 'ready' | 'error'; percent: number };
}

export const ExportSchema = z
	.object({
		start: z.number().min(0),
		end: z.number().positive(),
		crop: RectSchema.nullable(),
		tracks: z.array(z.number().int().min(0).max(63)).max(64),
		format: z.enum(FORMATS),
		codec: z.enum(CODECS),
		videoKbps: z.number().int().min(MIN_VIDEO_KBPS).max(MAX_VIDEO_KBPS),
		rateMode: z.enum(['bitrate', 'size']),
		webp: WebpSchema,
	})
	.superRefine((o, ctx) => {
		if (o.end - o.start < 0.05) ctx.addIssue({ code: 'custom', path: ['end'], message: 'The clip is too short to export' });
		const problem = o.format === 'webp' ? null : codecProblem(o.format, o.codec);
		if (problem) ctx.addIssue({ code: 'custom', path: ['codec'], message: problem });
	});
export type ExportRequest = z.infer<typeof ExportSchema>;

export interface ExportJob {
	id: string;
	clipId: string;
	fileName: string;
	state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
	/** Null while there's no telling. */
	percent: number | null;
	fps: number | null;
	/** Bytes: so far, then of the finished file. */
	size: number;
	/** What's encoding it, for people: "NVIDIA GeForce RTX 4070 Ti (hevc_nvenc)". */
	encoder: string;
	/** Something worth knowing, such as the graphics card giving up. */
	note: string | null;
	error: string | null;
	/** The server's copy is gone: it's been downloaded. */
	downloaded: boolean;
}

export interface EncoderInfo {
	/** The card in use; null when everything runs on the CPU. */
	gpu: string | null;
	codecs: Record<Codec, { encoder: string; hardware: boolean }>;
}
export interface EncoderCheck {
	encoder: string;
	hardware: boolean;
	label: string;
	/** Why it isn't the graphics card. */
	note: string | null;
}

export type ServerEvent = { type: 'clip'; clip: Clip } | { type: 'export'; job: ExportJob };
export interface ApiErrorBody {
	message: string;
	details?: unknown;
}
