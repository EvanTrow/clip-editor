import { z } from 'zod';
import { ASPECTS } from './crop.js';
import { CODECS, codecFor, FORMATS } from './formats.js';
import { MAX_VIDEO_KBPS, MIN_VIDEO_KBPS } from './size.js';

const fraction = z.number().min(0).max(1);
export const RectSchema = z.object({ x: fraction, y: fraction, width: fraction.positive(), height: fraction.positive() });

const CropSchema = z.object({ enabled: z.boolean(), aspect: z.enum(ASPECTS), rect: RectSchema });
const RateSchema = z.object({
	mode: z.enum(['bitrate', 'size']),
	videoKbps: z.number().int().min(MIN_VIDEO_KBPS).max(MAX_VIDEO_KBPS),
	targetMB: z.number().positive().max(1_000_000),
});
export const WebpSchema = z.object({
	quality: z.number().int().min(1).max(100),
	fps: z.number().int().min(1).max(60),
	width: z.number().int().min(16).max(4096),
});

const fields = {
	crop: CropSchema,
	format: z.enum(FORMATS),
	codec: z.enum(CODECS),
	rate: RateSchema,
	/** Audio tracks that are left out, counted from 0. OBS records the same kind of sound on the same track each time. */
	mutedTracks: z.array(z.number().int().min(0).max(63)).max(64),
	webp: WebpSchema,
	/** The preview's volume. */
	volume: fraction,
};

export const SettingsSchema = z.object(fields);
export type Settings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = z.strictObject(fields).partial();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export const DEFAULT_SETTINGS: Settings = {
	crop: { enabled: false, aspect: '16:9', rect: { x: 0, y: 0, width: 1, height: 1 } },
	format: 'mp4',
	codec: 'h265',
	rate: { mode: 'bitrate', videoKbps: 20_000, targetMB: 100 },
	mutedTracks: [],
	webp: { quality: 75, fps: 20, width: 720 },
	volume: 1,
};

/** Reads saved settings. Whatever is missing or damaged gets its default, and the rest is kept. */
export function readSettings(saved: unknown): Settings {
	const source = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
	const settings = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
	for (const [key, schema] of Object.entries(fields)) {
		const parsed = schema.safeParse(source[key]);
		if (parsed.success) settings[key] = parsed.data;
	}
	const result = settings as Settings;
	return { ...result, codec: codecFor(result.format, result.codec) };
}
