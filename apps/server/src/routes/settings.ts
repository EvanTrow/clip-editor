import { Hono } from 'hono';
import { z } from 'zod';
import { CODECS, SettingsPatchSchema, type EncoderCheck } from '@clip-editor/shared';
import { parseJson, parseQuery } from '../http/errors.js';
import type { Encoders } from '../services/encoders.js';
import type { SettingsStore } from '../services/settings-store.js';

export function settingsRoutes(settings: SettingsStore) {
	const app = new Hono();
	app.get('/', async (c) => c.json(await settings.get()));
	app.patch('/', async (c) => c.json(await settings.update(await parseJson(c, SettingsPatchSchema))));
	return app;
}

const side = z.coerce.number().int().min(2).max(16_384);
const CheckSchema = z.object({ codec: z.enum(CODECS), width: side, height: side, bitDepth: z.coerce.number().int().min(8).max(12).default(8) });

export function encoderRoutes(encoders: Encoders) {
	const app = new Hono();
	app.get('/', async (c) => c.json(await encoders.info()));
	/** What would encode a picture of this size. */
	app.get('/check', async (c) => {
		const { codec, width, height, bitDepth } = parseQuery(c, CheckSchema);
		const { encoder, hardware, label, note } = await encoders.pick(codec, { width, height }, bitDepth);
		return c.json({ encoder, hardware, label, note } satisfies EncoderCheck);
	});
	return app;
}
