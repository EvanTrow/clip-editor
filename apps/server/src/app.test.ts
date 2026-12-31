import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Clip } from '@clip-editor/shared';
import { createApp } from './app.js';
import { ClipStore } from './services/clips.js';
import { Encoders } from './services/encoders.js';
import { EventBus } from './services/events.js';
import { Exporter } from './services/exports.js';
import { SettingsStore } from './services/settings-store.js';

let dir: string;
let clips: ClipStore;
let app: ReturnType<typeof createApp>;
const headers = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };

function build(token?: string) {
	// No FFmpeg needed: these tests never get as far as a real video.
	const tools = { ffmpeg: 'no-such-ffmpeg', ffprobe: 'no-such-ffprobe' };
	const bus = new EventBus();
	const encoders = new Encoders(tools.ffmpeg, 'cpu');
	clips = new ClipStore({ workDir: path.join(dir, 'work'), tools, encoders, bus });
	const exporter = new Exporter({ clips, tools, encoders, bus });
	return createApp({ settings: new SettingsStore(path.join(dir, 'settings.json')), encoders, clips, exporter, bus, token });
}
beforeEach(async () => {
	dir = await mkdtemp(path.join(os.tmpdir(), 'clip-app-'));
	app = build();
	await clips.start();
});
afterEach(async () => {
	await clips.stop();
	await rm(dir, { recursive: true, force: true });
});

const create = async (size: number, name = 'a.mp4') =>
	(await (await app.request('/api/clips', { method: 'POST', headers, body: JSON.stringify({ name, size }) })).json()) as Clip;
const send = (id: string, offset: number, body: string) => app.request(`/api/clips/${id}/source?offset=${offset}`, { method: 'PUT', headers, body });

describe('uploading', () => {
	it('takes pieces in order and says where to carry on', async () => {
		const { id } = await create(10);
		expect(await (await send(id, 0, 'hello')).json()).toMatchObject({ received: 5, state: 'uploading' });
		const wrong = await send(id, 0, 'hello');
		expect(wrong.status).toBe(409);
		expect(await wrong.json()).toMatchObject({ details: { received: 5 } });
		expect((await send(id, 5, 'world')).status).toBe(200);
		expect(await readFile(path.join(dir, 'work', id, 'source'), 'utf8')).toBe('helloworld');
	});
	it('refuses more than was announced', async () => {
		const { id } = await create(3);
		expect((await send(id, 0, 'hello')).status).toBe(400);
	});
	it('says when a file isn’t a video', async () => {
		const { id } = await create(5);
		await send(id, 0, 'hello');
		await clips.get(id).work;
		expect(clips.get(id).clip).toMatchObject({ state: 'error', error: 'This file can’t be read as a video' });
	});
	it('gives a clip’s name no say in where it’s kept', async () => {
		const { id } = await create(5, '../../evil.mp4');
		expect(clips.get(id).source).toBe(path.join(dir, 'work', id, 'source'));
	});
});

describe('cleaning up', () => {
	it('deletes an uploaded clip with everything made for it', async () => {
		const { id } = await create(5);
		expect((await app.request(`/api/clips/${id}`, { method: 'DELETE', headers })).status).toBe(204);
		expect(await readdir(path.join(dir, 'work'))).toEqual([]);
		expect((await app.request(`/api/clips/${id}`)).status).toBe(404);
	});
	it('never touches a recording opened from disk', async () => {
		const original = path.join(dir, 'recording.mp4');
		await writeFile(original, 'precious');
		const closed = await clips.openLocal(original);
		await clips.remove(closed);
		await clips.openLocal(original);
		await clips.sweep(Date.now() + 48 * 3_600_000);
		await clips.openLocal(original);
		await clips.stop();
		expect(await readFile(original, 'utf8')).toBe('precious');
		expect(await readdir(path.join(dir, 'work'))).toEqual([]);
	});
	it('drops idle clips, but not one that’s being exported', async () => {
		const [idle, busy] = [await create(5), await create(5)];
		clips.get(busy.id).busy++;
		await clips.sweep(Date.now() + 25 * 3_600_000);
		expect(() => clips.get(idle.id)).toThrow();
		expect(clips.get(busy.id).clip.id).toBe(busy.id);
	});
	it('clears an earlier run’s clips at startup, and nothing else', async () => {
		const work = path.join(dir, 'work');
		await mkdir(path.join(work, '0b7f9d4e-1c55-4a8e-9a39-6e7d2f1c0a11'));
		await mkdir(path.join(work, 'my folder'));
		await writeFile(path.join(work, 'note.txt'), 'x');
		await clips.start();
		expect((await readdir(work)).sort()).toEqual(['my folder', 'note.txt']);
	});
});

describe('access', () => {
	it('refuses changes that another website could send', async () => {
		expect((await app.request('/api/settings', { method: 'PATCH', body: '{}' })).status).toBe(403);
		expect((await app.request('/api/settings', { method: 'PATCH', headers, body: '{"format":"mov"}' })).status).toBe(200);
	});
	it('refuses everything without the Windows app’s token', async () => {
		const guarded = build('secret');
		expect((await guarded.request('/api/settings')).status).toBe(403);
		expect((await guarded.request('/api/settings', { headers: { Cookie: 'clip_editor_token=secret' } })).status).toBe(200);
	});
	it('has no way to open a file by its path', async () => {
		const res = await app.request('/api/clips', { method: 'POST', headers, body: JSON.stringify({ name: 'C:\\x.mp4', size: 5, path: 'C:\\x.mp4' }) });
		const clip = (await res.json()) as Clip;
		expect((await stat(clips.get(clip.id).source)).size).toBe(0);
	});
	it('checks settings', async () => expect((await app.request('/api/settings', { method: 'PATCH', headers, body: '{"format":"exe"}' })).status).toBe(400));
});
