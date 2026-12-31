import { Hono } from 'hono';
import type { Format } from '@clip-editor/shared';
import { ApiError } from '../http/errors.js';
import { attachment, sendFile } from '../http/files.js';
import type { Exporter } from '../services/exports.js';

const TYPES: Record<Format, string> = {
	mp4: 'video/mp4',
	mkv: 'video/x-matroska',
	mov: 'video/quicktime',
	webm: 'video/webm',
	webp: 'image/webp',
};

export function exportRoutes(exporter: Exporter) {
	const app = new Hono();
	app.get('/:id', (c) => c.json(exporter.get(c.req.param('id')).job));
	app.delete('/:id', async (c) => c.json(await exporter.cancel(c.req.param('id'))));
	/** The finished file. It's deleted here once all of it has been sent. */
	app.get('/:id/download', (c) => {
		const { job, file, request } = exporter.get(c.req.param('id'));
		if (job.state !== 'done') throw new ApiError(409, 'This export isn’t finished');
		if (job.downloaded) throw new ApiError(410, 'This export was already downloaded. Export it again to get another copy.');
		return sendFile(
			c,
			file,
			{ 'Content-Type': TYPES[request.format], 'Content-Disposition': attachment(job.fileName), 'Cache-Control': 'no-store' },
			() => void exporter.downloaded(job.id)
		);
	});
	return app;
}
