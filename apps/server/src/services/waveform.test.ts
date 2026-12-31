import { expect, it } from 'vitest';
import { waveform } from './waveform.js';

const pcm = (samples: number[]) => Buffer.from(Int16Array.from(samples).buffer);
const points = (w: { peaks: string }) => [...Buffer.from(w.peaks, 'base64')];

it('keeps the loudest sample of each stretch', () => {
	const samples = new Array<number>(8000).fill(0);
	samples[10] = -32768;
	samples[7999] = 16384;
	const wave = waveform(pcm(samples));
	expect(wave.perSecond).toBe(200);
	expect(points(wave)).toHaveLength(200);
	expect(points(wave)[0]).toBe(255);
	expect(points(wave)[1]).toBe(0);
	expect(points(wave)[199]).toBe(128);
});
it('stays small for long recordings', () => expect(points(waveform(Buffer.alloc(2 * 100 * 3600), 100)).length).toBeLessThanOrEqual(24_000));
