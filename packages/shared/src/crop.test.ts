import { describe, expect, it } from 'vitest';
import { cropPixels, fitRect, refitRect, resizeRect } from './crop.js';

const wide = { width: 5120, height: 1440 };
const full = { x: 0, y: 0, width: 1, height: 1 };

describe('crop', () => {
	it('takes the middle 16:9 of a 32:9 recording', () =>
		expect(cropPixels(refitRect('16:9', full, wide), wide)).toEqual({ width: 2560, height: 1440, x: 1280, y: 0 }));
	it('makes every shape the right one', () => {
		expect(cropPixels(refitRect('21:9', full, wide), wide)).toMatchObject({ width: 3360, height: 1440 });
		expect(cropPixels(refitRect('1:1', full, wide), wide)).toMatchObject({ width: 1440, height: 1440 });
		expect(cropPixels(refitRect('9:16', full, wide), wide)).toMatchObject({ width: 810, height: 1440 });
		expect(cropPixels(refitRect('16:9', full, { width: 1440, height: 2560 }), { width: 1440, height: 2560 })).toMatchObject({ width: 1440, height: 810 });
	});
	it('keeps a saved crop on a recording of another shape', () => {
		const saved = refitRect('16:9', full, wide);
		expect(fitRect('16:9', saved, wide)).toEqual(saved);
		expect(fitRect('16:9', saved, { width: 1920, height: 1080 })).toEqual(full);
	});
	it('stays inside the picture', () => {
		const r = fitRect('free', { x: 0.9, y: -0.2, width: 0.4, height: 0.5 }, wide);
		expect(r.x + r.width).toBeLessThanOrEqual(1);
		expect(r.y).toBeGreaterThanOrEqual(0);
	});
	it('resizes from a corner, with the opposite one staying put', () => {
		const start = refitRect('16:9', full, wide);
		const r = resizeRect('16:9', start, { x: -1, y: -1 }, { x: 0.5, y: 0.5 }, wide);
		expect(r.x + r.width).toBeCloseTo(0.75);
		expect(r.y + r.height).toBeCloseTo(1);
		expect(cropPixels(r, wide)).toMatchObject({ width: 1280, height: 720 });
		const past = resizeRect('16:9', start, { x: 1, y: 1 }, { x: 5, y: 5 }, wide);
		expect(past.y + past.height).toBeLessThanOrEqual(1);
	});
	it('always gives even pixels that fit', () => {
		for (const source of [wide, { width: 1921, height: 1081 }, { width: 853, height: 479 }])
			for (let i = 0; i < 200; i++) {
				const rect = fitRect(
					'free',
					{ x: ((i * 37) % 97) / 97, y: ((i * 53) % 89) / 89, width: ((i * 7) % 83) / 83, height: ((i * 11) % 79) / 79 },
					source
				);
				const p = cropPixels(rect, source);
				for (const n of [p.x, p.y, p.width, p.height]) expect(n % 2).toBe(0);
				expect(p.x + p.width).toBeLessThanOrEqual(source.width);
				expect(p.y + p.height).toBeLessThanOrEqual(source.height);
			}
	});
});
