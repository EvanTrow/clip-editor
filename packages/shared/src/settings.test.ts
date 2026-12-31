import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, readSettings, SettingsPatchSchema } from './settings.js';

describe('settings', () => {
	it('starts with MP4, H.265 and no crop', () => expect(readSettings(undefined)).toMatchObject({ format: 'mp4', codec: 'h265', crop: { enabled: false } }));
	it('keeps what’s good in a damaged file', () => {
		const read = readSettings({ format: 'mkv', codec: 'nonsense', volume: 9, mutedTracks: [2], unknown: 1 });
		expect(read).toEqual({ ...DEFAULT_SETTINGS, format: 'mkv', mutedTracks: [2] });
	});
	it('never pairs a container with a codec it can’t hold', () => expect(readSettings({ format: 'webm', codec: 'h264' }).codec).toBe('av1'));
	it('refuses unknown fields in a change', () => expect(SettingsPatchSchema.safeParse({ nope: 1 }).success).toBe(false));
});
