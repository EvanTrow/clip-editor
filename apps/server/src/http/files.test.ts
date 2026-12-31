import { expect, it } from 'vitest';
import { attachment, parseRange } from './files.js';

it('reads ranges', () => {
	expect(parseRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 });
	expect(parseRange('bytes=2-4', 10)).toEqual({ start: 2, end: 4 });
	expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
	expect(parseRange('bytes=10-', 10)).toBe('unsatisfiable');
	expect(parseRange(undefined, 10)).toBeNull();
});
it('names downloads safely', () => expect(attachment('Tür "1".mp4')).toBe(`attachment; filename="T_r _1_.mp4"; filename*=UTF-8''T%C3%BCr%20%221%22.mp4`));
