import { expect, it } from 'vitest';
import { formatMB, formatNumber, formatTime, tickStep } from './format';

it('formats times', () => {
	expect(formatTime(0)).toBe('0:00.00');
	expect(formatTime(65.254)).toBe('1:05.25');
	expect(formatTime(59.999)).toBe('1:00.00');
	expect(formatTime(3725.5)).toBe('1:02:05.50');
});
it('formats sizes and numbers', () => {
	expect(formatMB(9.5)).toBe('9.50 MB');
	expect(formatMB(1124.5)).toBe('1.12 GB');
	expect(formatNumber(20)).toBe('20');
	expect(formatNumber(8.456)).toBe('8.46');
});
it('spaces the timeline’s marks', () => {
	expect(tickStep(38, 3000)).toBe(2);
	expect(tickStep(38, 300)).toBe(15);
});
