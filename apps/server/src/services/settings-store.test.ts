import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@clip-editor/shared';
import { SettingsStore } from './settings-store.js';

let dir: string;
let file: string;
beforeEach(async () => {
	dir = await mkdtemp(path.join(os.tmpdir(), 'clip-settings-'));
	file = path.join(dir, 'data', 'settings.json');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it('starts with the defaults and remembers changes', async () => {
	const store = new SettingsStore(file);
	expect(await store.get()).toEqual(DEFAULT_SETTINGS);
	await store.update({ crop: { ...DEFAULT_SETTINGS.crop, enabled: true }, mutedTracks: [1] });
	expect(await new SettingsStore(file).get()).toMatchObject({ crop: { enabled: true }, mutedTracks: [1] });
	expect(await readdir(path.dirname(file))).toEqual(['settings.json']);
});
it('keeps every change when several come at once', async () => {
	const store = new SettingsStore(file);
	await Promise.all([store.update({ volume: 0.5 }), store.update({ format: 'mkv' }), store.update({ mutedTracks: [3] })]);
	expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ volume: 0.5, format: 'mkv', mutedTracks: [3] });
});
it('uses the defaults for a file that isn’t JSON', async () => {
	await new SettingsStore(file).update({ volume: 0.5 });
	await writeFile(file, '{ "volume": 0.');
	expect(await new SettingsStore(file).get()).toEqual(DEFAULT_SETTINGS);
});
