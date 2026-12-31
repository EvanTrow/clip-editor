import { UPLOAD_CHUNK } from '@clip-editor/shared';
import { expect, it } from 'vitest';
import { ApiError } from './api';
import { sendInPieces } from './upload';

const size = UPLOAD_CHUNK * 2 + 5;
const signal = new AbortController().signal;

it('sends the pieces in order', async () => {
	const sent: number[][] = [];
	await sendInPieces(size, (from, to) => (sent.push([from, to]), Promise.resolve(to)), signal);
	expect(sent).toEqual([
		[0, UPLOAD_CHUNK],
		[UPLOAD_CHUNK, UPLOAD_CHUNK * 2],
		[UPLOAD_CHUNK * 2, size],
	]);
});
it('carries on from where the server got to', async () => {
	const offsets: number[] = [];
	await sendInPieces(
		size,
		(from, to) => {
			offsets.push(from);
			if (offsets.length === 1) return Promise.reject(new TypeError('network'));
			if (offsets.length === 2) return Promise.reject(new ApiError(409, 'x', { message: 'x', details: { received: 100 } }));
			return Promise.resolve(to);
		},
		signal,
		0
	);
	expect(offsets.slice(0, 3)).toEqual([0, 0, 100]);
});
it('gives up on a clip that’s gone', () => expect(sendInPieces(size, () => Promise.reject(new ApiError(404, 'gone')), signal, 0)).rejects.toThrow('gone'));
