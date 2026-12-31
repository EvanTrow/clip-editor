import { describe, expect, it } from 'vitest';
import { findMixes } from './mixes.js';

const RATE = 8000;
const SECONDS = 12;
const LENGTH = RATE * SECONDS;

/** Sound that's the same every time and unlike any other seed's: smoothed noise, on during the given seconds. */
function sound(seed: number, level: number, on: [number, number][] = [[0, SECONDS]]): Float64Array {
	const out = new Float64Array(LENGTH);
	let state = seed * 7919 + 1;
	let last = 0;
	for (let i = 0; i < LENGTH; i++) {
		state = (state * 1103515245 + 12345) % 2147483648;
		last = last * 0.7 + (state / 2147483648 - 0.5) * 0.6;
		if (on.some(([from, to]) => i >= from * RATE && i < to * RATE)) out[i] = last * level;
	}
	return out;
}
const pcm = (samples: Float64Array) => Int16Array.from(samples, (v) => Math.max(-32768, Math.min(32767, Math.round(v))));
/** Adds sounds up, each at a volume and a delay in samples. */
const mix = (...parts: [Float64Array, number?, number?][]) =>
	pcm(new Float64Array(LENGTH).map((_, i) => parts.reduce((sum, [s, volume = 1, delay = 0]) => sum + volume * (s[i - delay] ?? 0), 0)));

const game = sound(1, 9000);
const mic = sound(2, 6000, [[8, 10]]);
const chat = sound(3, 5000, [
	[2, 4],
	[6, 7],
]);

describe('findMixes', () => {
	it('finds a track that has all the others', async () =>
		expect(await findMixes([mix([game], [mic], [chat]), pcm(game), pcm(mic), pcm(chat)])).toEqual([{ track: 0, of: [1, 2, 3] }]));
	it('finds a mix of only some of them, wherever it is', async () =>
		expect(await findMixes([pcm(game), pcm(chat), mix([game], [mic]), pcm(mic)])).toEqual([{ track: 2, of: [0, 3] }]));
	it('finds it at another volume and out of step', async () =>
		expect(await findMixes([mix([game, 0.5, 219], [mic, 0.8, -240]), pcm(game), pcm(mic)])).toEqual([{ track: 0, of: [1, 2] }]));
	it('leaves separate tracks alone', async () => expect(await findMixes([pcm(game), pcm(mic), pcm(chat)])).toEqual([]));
	it('leaves a mix alone when it has something the others don’t', async () =>
		expect(await findMixes([mix([game], [mic], [chat, 0.5]), pcm(game), pcm(mic)])).toEqual([]));
	it('leaves a microphone that picks up the game alone', async () => expect(await findMixes([pcm(game), mix([game, 0.2, 100], [chat])])).toEqual([]));
	it('turns off one of two identical tracks', async () => expect(await findMixes([pcm(game), pcm(game)])).toEqual([{ track: 0, of: [1] }]));
	it('ignores silent tracks', async () => expect(await findMixes([new Int16Array(LENGTH), new Int16Array(LENGTH), pcm(game)])).toEqual([]));
	it('copes with no tracks, and with empty ones', async () => {
		expect(await findMixes([])).toEqual([]);
		expect(await findMixes([new Int16Array(0), pcm(game)])).toEqual([]);
	});
});
