import { describe, expect, it } from 'vitest';
import { codecFor, codecProblem, CODECS } from './formats.js';

describe('formats', () => {
	it('allows what each container holds', () => {
		const allowed = (format: Parameters<typeof codecProblem>[0]) => CODECS.filter((c) => codecProblem(format, c) === null);
		expect(allowed('mp4')).toEqual(['h264', 'h265', 'h266', 'av1']);
		expect(allowed('mkv')).toEqual(['h264', 'h265', 'h266', 'av1']);
		expect(allowed('mov')).toEqual(['h264', 'h265', 'h266']);
		expect(allowed('webm')).toEqual(['av1']);
		expect(allowed('webp')).toEqual([]);
	});
	it('says why not', () => expect(codecProblem('mov', 'av1')).toBe('MOV can’t hold AV1'));
	it('keeps the codec when it fits, else picks one that does', () => {
		expect(codecFor('mp4', 'h266')).toBe('h266');
		expect(codecFor('mov', 'av1')).toBe('h265');
		expect(codecFor('webm', 'h265')).toBe('av1');
		expect(codecFor('webp', 'h264')).toBe('h264');
	});
});
