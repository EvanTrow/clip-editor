import { setImmediate as breathe } from 'node:timers/promises';

/** A track that adds nothing: everything in it is also in these other tracks. */
export interface Mix {
	track: number;
	of: number[];
}

/** Samples compared at a time: about a second, at the 8 kHz the waveforms are read at. */
const BLOCK = 8192;
/** Recorders don't line their tracks up exactly. OBS's can be tens of milliseconds apart; this is 150. */
const MAX_LAG = 1200;
/** Each track is matched with a few neighbouring samples, for offsets that aren't whole samples and for small differences in tone. */
const REACH = 3;
const TAPS = REACH * 2 + 1;
/** How much of a long recording is used to work out the match. The result is then checked against all of it. */
const FIT_BLOCKS = 96;
const FFT_SIZE = BLOCK * 2;

/** What may be left of a mix once the other tracks are taken out of it, as a share of its energy: −13 dB. */
const LEFT_OVER = 10 ** (-13 / 10);
/** The same for each quarter of a second, which finds a voice that's only in the mix now and then. */
const LEFT_OVER_AT_ONCE = LEFT_OVER;
/** Moments that may be off, for sound that starts or stops in the middle of one. */
const MOMENTS_OFF = 0.02;
/** Quieter than this isn't heard: −55 dB below full scale, as energy per sample. */
const SILENCE = (32768 * 10 ** (-55 / 20)) ** 2;
/** A track has to explain this much of what's still unexplained to count as part of the mix. */
const WORTH_ADDING = 0.1;

/** Turns complex numbers into their spectrum, in place. */
function fft(re: Float64Array, im: Float64Array, inverse = false): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j]!, re[i]!];
			[im[i], im[j]] = [im[j]!, im[i]!];
		}
	}
	for (let size = 2; size <= n; size *= 2) {
		const angle = ((inverse ? 2 : -2) * Math.PI) / size;
		const [stepRe, stepIm] = [Math.cos(angle), Math.sin(angle)];
		for (let start = 0; start < n; start += size) {
			let [wRe, wIm] = [1, 0];
			for (let a = start, b = start + size / 2; a < start + size / 2; a++, b++) {
				const [tRe, tIm] = [re[b]! * wRe - im[b]! * wIm, re[b]! * wIm + im[b]! * wRe];
				re[b] = re[a]! - tRe;
				im[b] = im[a]! - tIm;
				re[a]! += tRe;
				im[a]! += tIm;
				[wRe, wIm] = [wRe * stepRe - wIm * stepIm, wRe * stepIm + wIm * stepRe];
			}
		}
	}
}

/** Solves a small symmetric system by elimination. */
function solve(matrix: number[][], right: number[]): number[] {
	const n = right.length;
	const m = matrix.map((row, i) => [...row, right[i]!]);
	for (let i = 0; i < n; i++) {
		let best = i;
		for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[best]![i]!)) best = r;
		[m[i], m[best]] = [m[best]!, m[i]!];
		const pivot = m[i]![i]! || 1e-9;
		for (let r = i + 1; r < n; r++) {
			const factor = m[r]![i]! / pivot;
			if (factor) for (let c = i; c <= n; c++) m[r]![c]! -= factor * m[i]![c]!;
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let i = n - 1; i >= 0; i--) {
		let sum = m[i]![n]!;
		for (let c = i + 1; c < n; c++) sum -= m[i]![c]! * x[c]!;
		x[i] = sum / (m[i]![i]! || 1e-9);
	}
	return x;
}

interface Part {
	track: number;
	lag: number;
	taps: number[];
}

/** Compares tracks of the same recording, as 16-bit mono samples at the same rate. */
class Comparison {
	private readonly length: number;
	private readonly blocks: number;
	private readonly energies: Float64Array[];

	constructor(private readonly tracks: Int16Array[]) {
		this.length = Math.max(0, ...tracks.map((t) => t.length));
		this.blocks = Math.ceil(this.length / BLOCK);
		this.energies = tracks.map((t) => {
			const energies = new Float64Array(this.blocks);
			for (let i = 0; i < t.length; i++) energies[Math.floor(i / BLOCK)]! += t[i]! ** 2;
			return energies;
		});
	}

	silent(track: number): boolean {
		return this.energies[track]!.every((e) => e < SILENCE * BLOCK);
	}

	/** The blocks to work with: where each of these tracks is loudest, so that one that rarely speaks counts too, and some spread out. */
	private chosen(tracks: number[]): number[] {
		if (this.blocks <= FIT_BLOCKS) return Array.from({ length: this.blocks }, (_, i) => i);
		const share = Math.floor(FIT_BLOCKS / (tracks.length + 1));
		const blocks = new Set(Array.from({ length: share }, (_, i) => Math.floor((i * this.blocks) / share)));
		for (const t of tracks) {
			const energies = this.energies[t]!;
			const loudest = Array.from(energies.keys()).sort((a, b) => energies[b]! - energies[a]!);
			for (const block of loudest.slice(0, share)) blocks.add(block);
		}
		return [...blocks].sort((a, b) => a - b);
	}

	/** What's left of a block of `track` without `parts`. */
	private rest(track: number, parts: Part[], block: number, out: Float64Array): void {
		const from = block * BLOCK;
		const own = this.tracks[track]!;
		for (let i = 0; i < BLOCK; i++) out[i] = own[from + i] ?? 0;
		for (const part of parts) {
			const other = this.tracks[part.track]!;
			for (let t = 0; t < TAPS; t++) {
				const gain = part.taps[t]!;
				const shift = from + part.lag + t - REACH;
				const [first, last] = [Math.max(0, -shift), Math.min(BLOCK, other.length - shift)];
				for (let i = first; i < last; i++) out[i]! -= gain * other[shift + i]!;
			}
		}
	}

	/** Where `other` fits best on what's left of `track`, and how much of that it explains. */
	private async align(rests: Float64Array[], blocks: number[], other: Int16Array): Promise<{ lag: number; explains: number }> {
		const [sumRe, sumIm] = [new Float64Array(FFT_SIZE), new Float64Array(FFT_SIZE)];
		let [left, energy] = [0, 0];
		for (const [n, block] of blocks.entries()) {
			// Both are real, so one transform does for the two of them.
			const [re, im] = [new Float64Array(FFT_SIZE), new Float64Array(FFT_SIZE)];
			const rest = rests[n]!;
			for (let i = 0; i < BLOCK; i++) {
				re[i] = rest[i]!;
				left += rest[i]! ** 2;
			}
			const from = block * BLOCK - MAX_LAG;
			for (let i = 0; i < BLOCK + 2 * MAX_LAG; i++) {
				const sample = other[from + i] ?? 0;
				im[i] = sample;
				if (i >= MAX_LAG && i < BLOCK + MAX_LAG) energy += sample ** 2;
			}
			fft(re, im);
			for (let k = 0; k < FFT_SIZE; k++) {
				const j = (FFT_SIZE - k) % FFT_SIZE;
				const [aRe, aIm] = [(re[k]! + re[j]!) / 2, (im[k]! - im[j]!) / 2];
				const [bRe, bIm] = [(im[k]! + im[j]!) / 2, (re[j]! - re[k]!) / 2];
				sumRe[k]! += aRe * bRe + aIm * bIm;
				sumIm[k]! += aRe * bIm - aIm * bRe;
			}
			if (n % 16 === 15) await breathe();
		}
		fft(sumRe, sumIm, true);
		let best = 0;
		for (let i = 0; i <= 2 * MAX_LAG; i++) if (sumRe[i]! > sumRe[best]!) best = i;
		const match = Math.max(0, sumRe[best]! / FFT_SIZE);
		return { lag: best - MAX_LAG, explains: left && energy ? match ** 2 / (left * energy) : 0 };
	}

	/** How loud each part is in `track`, worked out for all of them together. */
	private async fit(track: number, parts: Part[], blocks: number[]): Promise<void> {
		const size = parts.length * TAPS;
		const matrix = Array.from({ length: size }, () => new Array<number>(size).fill(0));
		const right = new Array<number>(size).fill(0);
		const own = this.tracks[track]!;
		const columns = Array.from({ length: size }, () => new Float64Array(BLOCK));
		for (const [n, block] of blocks.entries()) {
			const from = block * BLOCK;
			for (const [p, part] of parts.entries())
				for (let t = 0; t < TAPS; t++) {
					const column = columns[p * TAPS + t]!;
					const shift = from + part.lag + t - REACH;
					const other = this.tracks[part.track]!;
					for (let i = 0; i < BLOCK; i++) column[i] = other[shift + i] ?? 0;
				}
			for (let a = 0; a < size; a++) {
				const column = columns[a]!;
				for (let b = a; b < size; b++) {
					const against = columns[b]!;
					let sum = 0;
					for (let i = 0; i < BLOCK; i++) sum += column[i]! * against[i]!;
					matrix[a]![b]! += sum;
				}
				let sum = 0;
				for (let i = 0; i < BLOCK; i++) sum += column[i]! * (own[from + i] ?? 0);
				right[a]! += sum;
			}
			if (n % 8 === 7) await breathe();
		}
		for (let a = 0; a < size; a++) {
			for (let b = 0; b < a; b++) matrix[a]![b] = matrix[b]![a]!;
			// Neighbouring samples are much alike; this keeps the answer steady.
			matrix[a]![a]! *= 1 + 1e-4;
		}
		const taps = solve(matrix, right);
		for (const [p, part] of parts.entries()) part.taps = taps.slice(p * TAPS, (p + 1) * TAPS);
	}

	/** Whether nothing that can be heard is left of `track` without `parts`, anywhere in the recording. */
	private async covered(track: number, parts: Part[]): Promise<boolean> {
		const rest = new Float64Array(BLOCK);
		const own = this.tracks[track]!;
		const moment = BLOCK / 4;
		// The tracks are out of step, so at both ends some of the sound isn't in the others: it was cut off.
		const first = Math.max(0, ...parts.map((p) => REACH - p.lag));
		const last = Math.min(own.length, ...parts.map((p) => this.tracks[p.track]!.length - p.lag - REACH));
		let [total, left, moments, off] = [0, 0, 0, 0];
		for (let block = 0; block < this.blocks; block++) {
			this.rest(track, parts, block, rest);
			for (let start = 0; start < BLOCK; start += moment) {
				let [a, b] = [0, 0];
				const from = block * BLOCK;
				for (let i = Math.max(start, first - from); i < Math.min(start + moment, last - from); i++) {
					a += own[from + i]! ** 2;
					b += rest[i]! ** 2;
				}
				total += a;
				left += b;
				if (a < SILENCE * moment) continue;
				moments++;
				if (b > SILENCE * moment && b > a * LEFT_OVER_AT_ONCE) off++;
			}
			if (block % 32 === 31) await breathe();
		}
		return moments > 0 && left <= total * LEFT_OVER && off <= Math.max(1, moments * MOMENTS_OFF);
	}

	/** The tracks that `track` is made of, or null when it has something of its own. */
	async partsOf(track: number, others: number[]): Promise<number[] | null> {
		const blocks = this.chosen([track, ...others]);
		const parts: Part[] = [];
		const rests = blocks.map(() => new Float64Array(BLOCK));
		while (parts.length < others.length) {
			for (const [n, block] of blocks.entries()) this.rest(track, parts, block, rests[n]!);
			let best: { track: number; lag: number; explains: number } | null = null;
			for (const other of others)
				if (!parts.some((p) => p.track === other)) {
					const fit = await this.align(rests, blocks, this.tracks[other]!);
					if (!best || fit.explains > best.explains) best = { track: other, ...fit };
				}
			if (!best || best.explains < WORTH_ADDING) break;
			parts.push({ track: best.track, lag: best.lag, taps: [] });
			await this.fit(track, parts, blocks);
		}
		// A track that has to be subtracted isn't in the mix: the mix is the other one.
		if (!parts.length || parts.some((p) => p.taps.reduce((sum, t) => sum + t, 0) <= 0.05)) return null;
		return (await this.covered(track, parts)) ? parts.map((p) => p.track).sort((a, b) => a - b) : null;
	}
}

/**
 * Finds tracks that only repeat what others already have, such as OBS's track 1 when it carries everything. Playing one together with
 * its parts doubles their sound. A track with anything of its own is never among them.
 */
export async function findMixes(tracks: Int16Array[], signal?: AbortSignal): Promise<Mix[]> {
	const comparison = new Comparison(tracks);
	const left = tracks.map((_, i) => i).filter((i) => !comparison.silent(i));
	const mixes: Mix[] = [];
	// Real mixes first: a part can look like its mix while the other parts are quiet, and then the part should be the one that stays.
	for (const least of [2, 1])
		for (const track of [...left]) {
			signal?.throwIfAborted();
			const others = left.filter((i) => i !== track);
			const of = others.length ? await comparison.partsOf(track, others) : null;
			if (!of || of.length < least) continue;
			mixes.push({ track, of });
			left.splice(left.indexOf(track), 1);
		}
	return mixes.sort((a, b) => a.track - b.track);
}
