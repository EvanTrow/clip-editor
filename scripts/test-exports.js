// Exports a small test clip in every format and codec through the real API, and checks each file with ffprobe.
// Usage: npm run test:exports [-- http://host:port]   Without an address it starts two servers: one on the graphics card, one on the CPU.
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = ffmpeg.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1');
const headers = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };
const CASES = {
	mp4: ['h264', 'h265', 'h266', 'av1'],
	mkv: ['h264', 'h265', 'h266', 'av1'],
	mov: ['h264', 'h265', 'h266'],
	webm: ['av1'],
	webp: ['h265'],
};
const NAMES = { h264: 'h264', h265: 'hevc', h266: 'vvc', av1: 'av1' };
const dir = await mkdtemp(path.join(os.tmpdir(), 'clip-exports-'));
let failed = 0;

const json = async (url, options) => {
	const res = await fetch(url, { headers, ...options });
	const body = await res.json();
	if (!res.ok) throw new Error(`${url}: ${body.message}`);
	return body;
};
async function until(what, check) {
	for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
		const value = await check();
		if (value) return value;
	}
	throw new Error(`${what} took too long`);
}

async function suite(name, base, clipFile) {
	const source = await readFile(clipFile);
	const { id } = await json(`${base}/api/clips`, { method: 'POST', body: JSON.stringify({ name: 'test clip.mp4', size: source.length }) });
	await json(`${base}/api/clips/${id}/source?offset=0`, { method: 'PUT', body: source });
	const { clip } = await until('Reading the clip', async () => {
		const state = await json(`${base}/api/clips/${id}`);
		if (state.clip.state === 'error') throw new Error(state.clip.error);
		return state.clip.preview.state === 'ready' && state.clip.tracks.every((t) => t.ready) && state;
	});
	if (clip.tracks.length !== 4) throw new Error('Expected 4 tracks');
	console.log(`${name}: ${(await json(`${base}/api/encoders`)).gpu ?? 'CPU only'}`);

	for (const [format, codecs] of Object.entries(CASES))
		for (const codec of codecs) {
			const problems = [];
			const request = {
				...{ start: 0.5, end: 2.5, crop: { x: 0.25, y: 0, width: 0.5, height: 1 }, tracks: [0, 1, 3], format, codec },
				...{ videoKbps: 3000, rateMode: 'bitrate', webp: { quality: 60, fps: 10, width: 320 } },
			};
			try {
				const { id: jobId } = await json(`${base}/api/clips/${id}/exports`, { method: 'POST', body: JSON.stringify(request) });
				const job = await until(`${format} ${codec}`, async () => {
					const j = await json(`${base}/api/exports/${jobId}`);
					return ['done', 'error'].includes(j.state) && j;
				});
				if (job.state === 'error') throw new Error(job.error);
				const res = await fetch(`${base}/api/exports/${jobId}/download`);
				const file = path.join(dir, `${name}-${codec}.${format}`);
				await writeFile(file, Buffer.from(await res.arrayBuffer()));
				await until('Deleting the server’s copy', async () => (await fetch(`${base}/api/exports/${jobId}/download`)).status === 410);
				if (job.note) problems.push(job.note);
				if (format === 'webp') {
					const bytes = await readFile(file);
					const frames = bytes.toString('latin1').split('ANMF').length - 1;
					if (bytes.toString('latin1', 8, 12) !== 'WEBP' || frames < 15) problems.push(`${frames} frames`);
				} else {
					const { stdout } = await exec(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
					const { streams, format: info } = JSON.parse(stdout);
					const video = streams.find((s) => s.codec_type === 'video');
					const audio = streams.filter((s) => s.codec_type === 'audio');
					if (video.codec_name !== NAMES[codec]) problems.push(`codec ${video.codec_name}`);
					if (video.width !== 1280 || video.height !== 720) problems.push(`size ${video.width}x${video.height}`);
					if (Math.abs(info.duration - 2) > 0.1) problems.push(`duration ${info.duration}`);
					if (audio.length !== 1 || audio[0].channels !== 2) problems.push(`${audio.length} audio tracks`);
					if (audio[0]?.codec_name !== (format === 'webm' ? 'opus' : 'aac')) problems.push(`audio ${audio[0]?.codec_name}`);
					if (codec === 'h265' && format !== 'mkv' && video.codec_tag_string !== 'hvc1') problems.push(`tag ${video.codec_tag_string}`);
				}
				console.log(
					`${problems.length ? '✗' : '✓'} ${name} ${format} ${codec} ${job.encoder} ${(job.size / 1e6).toFixed(2)} MB ${problems.join(', ')}`
				);
			} catch (err) {
				problems.push(err.message);
				console.log(`✗ ${name} ${format} ${codec} ${err.message}`);
			}
			if (problems.length) failed++;
		}
	await fetch(`${base}/api/clips/${id}`, { method: 'DELETE', headers });
}

/** A server of its own, on a free port, with its own data folder. */
async function withServer(name, hwaccel, work) {
	const child = spawn(process.execPath, ['--conditions=development', '--import', 'tsx', 'apps/server/src/index.ts'], {
		env: { ...process.env, API_PORT: '0', DATA_DIR: path.join(dir, name), HWACCEL: hwaccel, WEB_ROOT: '' },
		stdio: ['ignore', 'pipe', 'inherit'],
	});
	try {
		const base = await new Promise((resolve, reject) => {
			child.stdout.on('data', (d) => {
				const url = /Listening on (\S+)/.exec(String(d))?.[1];
				if (url) resolve(url);
			});
			child.on('exit', () => reject(new Error('The server stopped')));
		});
		await work(base);
	} finally {
		const gone = new Promise((r) => child.once('exit', r));
		if (child.exitCode === null) {
			child.kill();
			await gone;
		}
	}
}

try {
	const clip = path.join(dir, 'clip.mp4');
	const tones = [220, 330, 440, 550].flatMap((f) => ['-f', 'lavfi', '-i', `sine=f=${f}:r=48000:d=3`]);
	await exec(ffmpeg, [
		...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=2560x720:r=30:d=3', ...tones, '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4'],
		...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', clip],
	]);
	const address = process.argv[2];
	if (address) await suite('server', address.replace(/\/$/, ''), clip);
	else await Promise.all([withServer('gpu', 'auto', (base) => suite('gpu', base, clip)), withServer('cpu', 'cpu', (base) => suite('cpu', base, clip))]);
} catch (err) {
	console.error(err);
	failed++;
} finally {
	await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} failed` : 'All exports are right.');
process.exitCode = failed ? 1 : 0;
