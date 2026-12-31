// Puts the FFmpeg that ships with the Windows app in vendor/ffmpeg. Does nothing when this version is already there.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Builds from the last day of a month are kept for two years; the daily ones disappear after two weeks.
const URL_ = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n9.1-7-gb19b76de55-win64-gpl-shared-9.1.zip';
const SHA256 = '65b78c3dd8e2885e1ac98f8ff39ae04fde4d88e9373fe30f24b87a4644ff3df4';

const vendor = fileURLToPath(new URL('../vendor/', import.meta.url));
const target = path.join(vendor, 'ffmpeg');
const marker = path.join(target, 'version.txt');

if (process.platform !== 'win32') throw new Error('The Windows app can only be built on Windows');
if ((await readFile(marker, 'utf8').catch(() => '')).trim() !== SHA256) {
	console.log(`Downloading ${URL_}`);
	const res = await fetch(URL_);
	if (!res.ok) throw new Error(`The download failed: ${res.status}`);
	const zip = Buffer.from(await res.arrayBuffer());
	const hash = createHash('sha256').update(zip).digest('hex');
	if (hash !== SHA256) throw new Error(`The download isn't the expected file: its SHA-256 is ${hash}`);

	const temp = path.join(vendor, 'unpacking');
	await rm(temp, { recursive: true, force: true });
	await rm(target, { recursive: true, force: true });
	await mkdir(temp, { recursive: true });
	await mkdir(target, { recursive: true });
	await writeFile(path.join(temp, 'ffmpeg.zip'), zip);
	// Windows' own tar reads zip files. The one in Git Bash doesn't.
	execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', 'ffmpeg.zip'], { cwd: temp });
	const [folder] = (await readdir(temp, { withFileTypes: true })).filter((e) => e.isDirectory());
	const root = path.join(temp, folder.name);
	await cp(path.join(root, 'bin'), target, { recursive: true, filter: (from) => path.basename(from) !== 'ffplay.exe' });
	await cp(path.join(root, 'LICENSE.txt'), path.join(target, 'LICENSE.txt'));
	await rm(temp, { recursive: true, force: true });
	await writeFile(marker, `${SHA256}\n`);
	console.log('FFmpeg is ready.');
}
