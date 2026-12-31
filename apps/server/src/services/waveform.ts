import type { Waveform } from '@clip-editor/shared';

/** Samples a second to read for drawing: enough to catch every peak that can be seen. */
export const WAVE_RATE = 8000;
const MAX_POINTS = 24_000;

/** The loudest sample in each stretch of 16-bit mono sound. Long recordings get fewer points a second. */
export function waveform(pcm: Buffer, sampleRate = WAVE_RATE): Waveform {
	const samples = Math.floor(pcm.length / 2);
	const seconds = samples / sampleRate;
	const perSecond = Math.max(1, Math.min(200, Math.floor(MAX_POINTS / Math.max(1, seconds))));
	const step = sampleRate / perSecond;
	const peaks = new Uint8Array(Math.ceil(samples / step));
	for (let i = 0; i < samples; i++) {
		const level = Math.min(255, Math.abs(pcm.readInt16LE(i * 2)) >> 7);
		const point = Math.floor(i / step);
		if (level > peaks[point]!) peaks[point] = level;
	}
	return { perSecond, peaks: Buffer.from(peaks).toString('base64') };
}
