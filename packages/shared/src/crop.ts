export const ASPECTS = ['16:9', '21:9', '4:3', '1:1', '9:16', 'free'] as const;
export type Aspect = (typeof ASPECTS)[number];

/** Part of a picture, as fractions of it (0–1), so it fits a recording of any resolution. */
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
export interface Size {
	width: number;
	height: number;
}
export interface PixelCrop extends Size {
	x: number;
	y: number;
}

/** The smallest crop, as a fraction of the picture's width or height. */
export const MIN_CROP = 0.05;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Width over height, in fractions of the source; null for a free crop. */
export function fractionRatio(aspect: Aspect, source: Size): number | null {
	if (aspect === 'free') return null;
	const [w, h] = aspect.split(':').map(Number) as [number, number];
	return ((w / h) * source.height) / source.width;
}

/** The largest crop of a shape that fits. */
export function largestSize(aspect: Aspect, source: Size): Size {
	const ratio = fractionRatio(aspect, source);
	if (ratio === null) return { width: 1, height: 1 };
	return ratio <= 1 ? { width: ratio, height: 1 } : { width: 1, height: 1 / ratio };
}

/** Keeps a crop inside the picture and in its shape, around the same centre and about the same size. */
export function fitRect(aspect: Aspect, rect: Rect, source: Size): Rect {
	const max = largestSize(aspect, source);
	const cx = rect.x + rect.width / 2;
	const cy = rect.y + rect.height / 2;
	let { width, height } = rect;
	if (aspect !== 'free') {
		const scale = clamp(Math.max(width / max.width, height / max.height), MIN_CROP, 1);
		width = max.width * scale;
		height = max.height * scale;
	}
	width = clamp(width, MIN_CROP * max.width, 1);
	height = clamp(height, MIN_CROP * max.height, 1);
	return { x: clamp(cx - width / 2, 0, 1 - width), y: clamp(cy - height / 2, 0, 1 - height), width, height };
}

/** The largest crop of a shape, around the same centre. */
export const refitRect = (aspect: Aspect, rect: Rect, source: Size) => fitRect(aspect, { ...centred(rect, largestSize(aspect, source)) }, source);
const centred = (rect: Rect, size: Size): Rect => ({ x: rect.x + (rect.width - size.width) / 2, y: rect.y + (rect.height - size.height) / 2, ...size });

/**
 * Drags a corner to a point, with the opposite corner staying where it is. `corner`: -1 for left or top, 1 for right or bottom.
 */
export function resizeRect(aspect: Aspect, rect: Rect, corner: { x: -1 | 1; y: -1 | 1 }, point: { x: number; y: number }, source: Size): Rect {
	const fixedX = corner.x === 1 ? rect.x : rect.x + rect.width;
	const fixedY = corner.y === 1 ? rect.y : rect.y + rect.height;
	const roomX = corner.x === 1 ? 1 - fixedX : fixedX;
	const roomY = corner.y === 1 ? 1 - fixedY : fixedY;
	let width = (point.x - fixedX) * corner.x;
	let height = (point.y - fixedY) * corner.y;
	const ratio = fractionRatio(aspect, source);
	if (ratio === null) {
		width = clamp(width, Math.min(MIN_CROP, roomX), roomX);
		height = clamp(height, Math.min(MIN_CROP, roomY), roomY);
	} else {
		const max = Math.min(roomX, roomY * ratio);
		width = clamp(Math.max(width, height * ratio), Math.min(MIN_CROP * largestSize(aspect, source).width, max), max);
		height = width / ratio;
	}
	return { x: corner.x === 1 ? fixedX : fixedX - width, y: corner.y === 1 ? fixedY : fixedY - height, width, height };
}

const evenDown = (n: number) => Math.floor(n / 2) * 2;
const even = (n: number) => Math.round(n / 2) * 2;

/** The crop in whole pixels. Encoders need even sizes, and video stores its colours for every second pixel. */
export function cropPixels(rect: Rect, source: Size): PixelCrop {
	const width = clamp(even(rect.width * source.width), 2, evenDown(source.width));
	const height = clamp(even(rect.height * source.height), 2, evenDown(source.height));
	return {
		width,
		height,
		x: clamp(even(rect.x * source.width), 0, evenDown(source.width - width)),
		y: clamp(even(rect.y * source.height), 0, evenDown(source.height - height)),
	};
}
