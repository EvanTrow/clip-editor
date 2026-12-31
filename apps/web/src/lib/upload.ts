import { UPLOAD_CHUNK, type Clip } from '@clip-editor/shared';
import { ApiError } from './api';

const RETRIES = 5;

/** Where the server says to carry on; null when it didn't say. */
const receivedOf = (err: unknown): number | null => {
	const details = err instanceof ApiError ? (err.details as { details?: { received?: unknown } } | null)?.details : undefined;
	return typeof details?.received === 'number' ? details.received : null;
};

/**
 * Sends a file in pieces. One that fails is sent again, from wherever the server got to.
 * `send` puts one piece on the server, and resolves with how much of the file it has then.
 */
export async function sendInPieces(size: number, send: (offset: number, end: number) => Promise<number>, signal: AbortSignal, wait = 1000): Promise<void> {
	let offset = 0;
	let failures = 0;
	while (offset < size) {
		signal.throwIfAborted();
		try {
			offset = await send(offset, Math.min(size, offset + UPLOAD_CHUNK));
			failures = 0;
		} catch (err) {
			signal.throwIfAborted();
			const received = receivedOf(err);
			if (++failures > RETRIES || (received === null && err instanceof ApiError && err.status < 500)) throw err;
			if (received !== null) offset = received;
			await new Promise((r) => setTimeout(r, wait * failures));
		}
	}
}

export const uploadFile = (id: string, file: File, onProgress: (received: number) => void, signal: AbortSignal) =>
	sendInPieces(
		file.size,
		async (offset, end) => {
			const res = await fetch(`/api/clips/${id}/source?offset=${offset}`, {
				method: 'PUT',
				headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/octet-stream' },
				body: file.slice(offset, end),
				signal,
			});
			const body = (await res.json().catch(() => null)) as (Clip & { message?: string }) | null;
			if (!res.ok || !body) throw new ApiError(res.status, body?.message ?? 'The upload was interrupted', body);
			onProgress(body.received);
			return body.received;
		},
		signal
	);
