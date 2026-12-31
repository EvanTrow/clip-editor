import { Hono } from 'hono';
import { z } from 'zod';
import { CreateClipSchema, ExportSchema, UPLOAD_CHUNK } from '@clip-editor/shared';
import { ApiError, parseJson, parseQuery } from '../http/errors.js';
import { sendFile } from '../http/files.js';
import type { ClipStore } from '../services/clips.js';
import type { Exporter } from '../services/exports.js';

const OffsetSchema = z.object({ offset: z.coerce.number().int().min(0) });

export function clipRoutes(clips: ClipStore, exporter: Exporter) {
	const app = new Hono();
	const track = (value: string) => (/^\d{1,2}$/.test(value) ? Number(value) : -1);

	app.post('/', async (c) => c.json(await clips.create(await parseJson(c, CreateClipSchema)), 201));
	app.get('/:id', (c) => c.json({ clip: clips.get(c.req.param('id')).clip, exports: exporter.forClip(c.req.param('id')) }));
	app.delete('/:id', async (c) => {
		await clips.remove(c.req.param('id'));
		return c.body(null, 204);
	});

	/** One piece of the recording, as the raw request body. */
	app.put('/:id/source', async (c) => {
		if (Number(c.req.header('content-length') ?? 0) > UPLOAD_CHUNK) throw new ApiError(413, 'Send the clip in smaller pieces');
		return c.json(await clips.receive(c.req.param('id'), parseQuery(c, OffsetSchema).offset, c.req.raw.body));
	});

	app.get('/:id/preview', (c) => {
		const entry = clips.get(c.req.param('id'));
		if (entry.clip.preview.state !== 'ready') throw new ApiError(404, 'The preview isn’t ready yet');
		return sendFile(c, clips.previewFile(entry), { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=86400' });
	});
	app.get('/:id/tracks/:track/audio', (c) => {
		const entry = clips.get(c.req.param('id'));
		const index = track(c.req.param('track'));
		if (!entry.clip.tracks[index]?.ready) throw new ApiError(404, 'That track isn’t ready yet');
		return sendFile(c, clips.trackFile(entry, index), { 'Content-Type': 'audio/mp4', 'Cache-Control': 'private, max-age=86400' });
	});
	app.get('/:id/tracks/:track/waveform', (c) => {
		const wave = clips.get(c.req.param('id')).waves.get(track(c.req.param('track')));
		if (!wave) throw new ApiError(404, 'That waveform isn’t ready yet');
		return c.json(wave);
	});

	app.post('/:id/exports', async (c) => c.json(exporter.create(c.req.param('id'), await parseJson(c, ExportSchema)), 201));
	return app;
}
