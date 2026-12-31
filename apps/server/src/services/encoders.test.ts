import { describe, expect, it } from 'vitest';
import type { Run } from './ffmpeg.js';
import { cardsToTry, Encoders, type HwChoice, type RenderNode } from './encoders.js';

/** An FFmpeg where only some encoders work, up to some width for H.264. */
function fake(working: string[], o: { platform?: NodeJS.Platform; nodes?: RenderNode[]; choice?: HwChoice; h264Width?: number } = {}) {
	const tried: string[] = [];
	const run: Run = (bin, args) => {
		if (bin === 'nvidia-smi') return Promise.resolve(Buffer.from('NVIDIA GeForce RTX 4070 Ti\n'));
		const encoder = args[args.indexOf('-c:v') + 1]!;
		const device = args.find((a) => a.startsWith('vaapi=va:'))?.slice(9);
		const width = Number(/s=(\d+)x/.exec(args.join(' '))![1]);
		tried.push(device ? `${encoder}@${device}` : encoder);
		const ok = working.some((w) => w === encoder || w === `${encoder}@${device}`) && !(encoder.startsWith('h264') && width > (o.h264Width ?? 4096));
		return ok ? Promise.resolve(Buffer.alloc(0)) : Promise.reject(new Error('[x @ 1] No capable devices found\nmore'));
	};
	const encoders = new Encoders('ffmpeg', o.choice ?? 'auto', { run, platform: o.platform ?? 'linux', nodes: () => Promise.resolve(o.nodes ?? []) });
	return { encoders, tried };
}
const intel = { path: '/dev/dri/renderD128', vendor: 'intel' } as const;
const amd = { path: '/dev/dri/renderD129', vendor: 'amd' } as const;

describe('finding a graphics card', () => {
	it('prefers NVIDIA and uses its name', async () => {
		const { encoders } = fake(['h264_nvenc', 'hevc_nvenc', 'av1_nvenc', 'hevc_qsv'], { nodes: [intel] });
		expect(await encoders.info()).toEqual({
			gpu: 'NVIDIA GeForce RTX 4070 Ti',
			codecs: {
				h264: { encoder: 'h264_nvenc', hardware: true },
				h265: { encoder: 'hevc_nvenc', hardware: true },
				h266: { encoder: 'libvvenc', hardware: false },
				av1: { encoder: 'av1_nvenc', hardware: true },
			},
		});
	});
	it('goes on to Intel, and through VAAPI for what QSV can’t do', async () => {
		const { encoders } = fake(['hevc_qsv', 'av1_qsv', 'h264_vaapi'], { nodes: [intel, amd] });
		const info = await encoders.info();
		expect(info.gpu).toBe('Intel GPU');
		expect(info.codecs.h265.encoder).toBe('hevc_qsv');
		expect(info.codecs.h264.encoder).toBe('h264_vaapi');
	});
	it('goes on to AMD: VAAPI on its own device on Linux, AMF on Windows', async () => {
		const linux = fake(['hevc_vaapi@/dev/dri/renderD129'], { nodes: [intel, amd] });
		expect((await linux.encoders.info()).gpu).toBe('AMD GPU');
		expect((await linux.encoders.pick('h265', { width: 1920, height: 1080 }, 8)).target.device).toBe('/dev/dri/renderD129');
		const windows = fake(['h264_amf', 'hevc_amf'], { platform: 'win32' });
		expect((await windows.encoders.info()).codecs.h265.encoder).toBe('hevc_amf');
		expect(windows.tried.some((t) => t.includes('vaapi'))).toBe(false);
	});
	it('uses the CPU when nothing works, or when told to', async () => {
		const none = fake([]);
		expect(await none.encoders.pick('h265', { width: 1920, height: 1080 }, 8)).toMatchObject({
			encoder: 'libx265',
			hardware: false,
			note: 'No supported graphics card was found',
		});
		const off = fake(['hevc_nvenc'], { choice: 'cpu' });
		expect((await off.encoders.info()).gpu).toBeNull();
		expect(off.tried).toEqual([]);
	});
	it('only tries the chosen make', () => expect(cardsToTry('amd', 'linux', [intel, amd]).map((c) => c.vendor)).toEqual(['amd']));
	it('tries a card of an unknown make both ways', () =>
		expect(cardsToTry('auto', 'linux', [{ path: '/dev/dri/renderD128', vendor: null }]).map((c) => c.vendor)).toEqual(['nvidia', 'intel', 'amd']));
});

describe('picking an encoder', () => {
	it('uses the CPU for sizes the card refuses, checking each only once', async () => {
		const { encoders, tried } = fake(['h264_nvenc', 'hevc_nvenc']);
		const wide = { width: 5120, height: 1440 };
		expect(await encoders.pick('h264', wide, 8)).toMatchObject({ encoder: 'libx264', note: 'NVIDIA GeForce RTX 4070 Ti can’t encode H.264 at 5120×1440' });
		const count = tried.length;
		await encoders.pick('h264', wide, 8);
		expect(tried).toHaveLength(count);
		expect(await encoders.pick('h264', { width: 2560, height: 1440 }, 8)).toMatchObject({ encoder: 'h264_nvenc', hardware: true, note: null });
		expect(await encoders.pick('h265', wide, 8)).toMatchObject({ encoder: 'hevc_nvenc' });
	});
	it('says so when the card lacks a codec', async () => {
		const { encoders } = fake(['h264_nvenc']);
		expect((await encoders.pick('av1', { width: 1280, height: 720 }, 8)).note).toBe('NVIDIA GeForce RTX 4070 Ti can’t encode AV1');
		expect((await encoders.pick('h266', { width: 1280, height: 720 }, 8)).encoder).toBe('libvvenc');
	});
});
