import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Context } from 'hono';
import { ApiError } from './errors.js';

/** Reads this much at a time. */
const CHUNK = 512 * 1024;

/** `attachment` with a file name of any characters (RFC 6266), plus a plain one for clients that only read that. */
export function attachment(name: string): string {
	const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
	const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
	return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/** The one byte range a request asks for. Null: send it all. `unsatisfiable`: it starts past the end. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
	const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
	if (!m || (!m[1] && !m[2])) return null;
	if (!m[1]) {
		const last = Number(m[2]);
		return last && size ? { start: Math.max(0, size - last), end: size - 1 } : 'unsatisfiable';
	}
	const start = Number(m[1]);
	const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
	if (start >= size) return 'unsatisfiable';
	return end < start ? null : { start, end };
}

/** Sends a file, or the part of it that was asked for. `onEnd` runs after the file's last byte has been handed over. */
export async function sendFile(c: Context, file: string, headers: Record<string, string>, onEnd?: () => void): Promise<Response> {
	const info = await stat(file).catch(() => null);
	if (!info?.isFile()) throw new ApiError(404, 'That file isn’t there any more');
	const range = parseRange(c.req.header('range'), info.size);
	if (range === 'unsatisfiable') return c.body(null, 416, { 'Content-Range': `bytes */${info.size}` });
	const { start, end } = range ?? { start: 0, end: info.size - 1 };
	const source = createReadStream(file, { start, end, highWaterMark: CHUNK });
	const chunks = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
	const body = new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				const next = await chunks.next();
				if (!next.done) return controller.enqueue(next.value);
				controller.close();
				if (end === info.size - 1) onEnd?.();
			},
			cancel() {
				source.destroy();
			},
		},
		{ highWaterMark: 0 }
	);
	return new Response(body, {
		status: range ? 206 : 200,
		headers: {
			'Accept-Ranges': 'bytes',
			'Content-Length': String(end - start + 1),
			'X-Content-Type-Options': 'nosniff',
			...(range ? { 'Content-Range': `bytes ${start}-${end}/${info.size}` } : {}),
			...headers,
		},
	});
}
