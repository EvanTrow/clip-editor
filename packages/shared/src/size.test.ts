import { describe, expect, it } from 'vitest';
import { bitrateForSize, encoderKbps, linkedRate, MIN_VIDEO_KBPS, sizeForBitrate } from './size.js';

describe('bitrate and size', () => {
	it('estimates the size of the whole sample clip', () => expect(sizeForBitrate(20_000, 38.28, true)).toBeCloseTo(96.7, 1));
	it('goes both ways', () => {
		for (const kbps of [500, 8000, 20_000, 150_000]) expect(bitrateForSize(sizeForBitrate(kbps, 12.5, true), 12.5, true)).toBe(kbps);
	});
	it('gives the video the room that sound doesn’t take', () => expect(bitrateForSize(10, 10, false) - bitrateForSize(10, 10, true)).toBe(192));
	it('keeps the typed side when the length changes', () => {
		const bySize = { mode: 'size', videoKbps: 1, targetMB: 50 } as const;
		expect(linkedRate(bySize, 10, true).sizeMB).toBe(50);
		expect(linkedRate(bySize, 20, true).sizeMB).toBe(50);
		expect(linkedRate(bySize, 20, true).videoKbps).toBeLessThan(linkedRate(bySize, 10, true).videoKbps);
		const byBitrate = { mode: 'bitrate', videoKbps: 8000, targetMB: 1 } as const;
		expect(linkedRate(byBitrate, 20, true)).toMatchObject({ videoKbps: 8000, tooSmall: false });
	});
	it('says when a size can’t be reached', () => {
		expect(linkedRate({ mode: 'size', videoKbps: 1, targetMB: 0.1 }, 60, true)).toMatchObject({ videoKbps: MIN_VIDEO_KBPS, tooSmall: true });
		expect(linkedRate({ mode: 'size', videoKbps: 1, targetMB: 10 }, 30, true).tooSmall).toBe(false);
	});
	it('aims under a typed size only', () => {
		expect(encoderKbps(10_000, 'size')).toBe(9600);
		expect(encoderKbps(10_000, 'bitrate')).toBe(10_000);
	});
	it('copes with no length', () => expect(bitrateForSize(10, 0, true)).toBe(MIN_VIDEO_KBPS));
});
