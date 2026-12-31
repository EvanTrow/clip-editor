import { describe, expect, it } from 'vitest';
import { encoderTestArgs, exportArgs, mixGraph, previewSize, type ExportRun } from './encode-args.js';

const base: ExportRun = {
	file: '/clips/a b.mp4',
	out: '/work/out.mp4',
	target: { api: 'nvenc', platform: 'linux' },
	video: { index: 0, width: 5120, height: 1440, pix_fmt: 'yuv420p', avg_frame_rate: '60/1', color_space: 'bt709' },
	tracks: [{ index: 1 }, { index: 3 }],
	start: 1.5,
	end: 6,
	crop: { width: 2560, height: 1440, x: 1280, y: 0 },
	format: 'mp4',
	codec: 'h265',
	kbps: 20_000,
	webp: { quality: 75, fps: 20, width: 720 },
};
const line = (o: Partial<ExportRun> = {}) => exportArgs({ ...base, ...o }).join(' ');

describe('export arguments', () => {
	it('cuts, crops, mixes and tags', () => {
		const args = line();
		expect(args).toContain('-hwaccel cuda -ss 1.500 -t 4.500');
		expect(args).toContain('crop=2560:1440:1280:0,setsar=1,format=nv12');
		expect(args).toContain('-c:v hevc_nvenc -b:v 20000k -maxrate 22000k');
		expect(args).toContain('[0:1]');
		expect(args).toContain('[0:3]');
		expect(args).toContain('amix=inputs=2:normalize=0');
		expect(args).toContain('-tag:v hvc1 -movflags +faststart');
		expect(args.endsWith('-f mp4 file:/work/out.mp4')).toBe(true);
	});
	it('leaves sound out when every track is off', () => {
		const args = line({ tracks: [] });
		expect(args).not.toMatch(/amix|-c:a|\[a\]/);
	});
	it('doesn’t mix a single track', () => expect(mixGraph([{ index: 2 }])).not.toContain('amix'));
	it('only tags H.265 for the containers Apple uses', () => {
		expect(line({ format: 'mkv' })).not.toContain('hvc1');
		expect(line({ codec: 'av1' })).not.toContain('hvc1');
	});
	it('uses Opus in WebM', () => expect(line({ format: 'webm', codec: 'av1' })).toContain('-c:a libopus'));
	it('keeps ten bits, except in H.264', () => {
		const video = { ...base.video, pix_fmt: 'yuv420p10le' };
		expect(line({ video })).toContain('format=p010le');
		expect(line({ video, codec: 'h264' })).toContain('format=nv12');
		expect(line({ codec: 'h266', target: { api: 'cpu' } })).toContain('format=yuv420p10le');
	});
	it('makes odd sizes even', () => expect(line({ crop: null, video: { ...base.video, width: 1921 } })).toContain('crop=trunc(iw/2)*2'));
	it('opens Intel and AMD cards by device on Linux', () => {
		const device = '/dev/dri/renderD129';
		const vaapi = line({ target: { api: 'vaapi', device, platform: 'linux' } });
		expect(vaapi).toContain(`-init_hw_device vaapi=va:${device} -filter_hw_device va -hwaccel vaapi -hwaccel_device va`);
		expect(vaapi).toContain('format=nv12,hwupload');
		expect(line({ target: { api: 'qsv', device, platform: 'linux' } })).toContain(`-init_hw_device vaapi=va:${device} -init_hw_device qsv=qs@va`);
		expect(line({ target: { api: 'qsv', platform: 'win32' } })).toContain('-init_hw_device qsv=qs:hw -hwaccel d3d11va');
		expect(line({ target: { api: 'amf', platform: 'win32' } })).toContain('-c:v hevc_amf');
	});
	it('makes a silent looping picture for WebP', () => {
		const args = line({ format: 'webp' });
		expect(args).toContain('fps=20');
		expect(args).toContain('-c:v libwebp_anim -quality 75 -loop 0');
		expect(args).not.toMatch(/nvenc|cuda|amix/);
	});
	it('tests an encoder at the size it’ll be used at', () =>
		expect(encoderTestArgs('h264', { api: 'nvenc' }, { width: 5120, height: 1440 }).join(' ')).toContain('s=5120x1440'));
	it('makes a preview that fits, never larger', () => {
		expect(previewSize({ width: 5120, height: 1440 })).toEqual({ width: 2560, height: 720 });
		expect(previewSize({ width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
	});
});
