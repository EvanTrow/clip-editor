import { readdir, readFile } from 'node:fs/promises';
import { CODEC_NAMES, CODECS, type Codec, type EncoderCheck, type EncoderInfo, type Size } from '@clip-editor/shared';
import { encoderName, encoderTestArgs, type Target } from './encode-args.js';
import { reason, run, type Run } from './ffmpeg.js';
import { createLogger } from './logger.js';

const log = createLogger('encoders');

type Vendor = 'nvidia' | 'intel' | 'amd';
export type HwChoice = 'auto' | Vendor | 'cpu';
export interface RenderNode {
	path: string;
	/** Null when Linux doesn't say. */
	vendor: Vendor | null;
}
interface Card {
	vendor: Vendor;
	/** Ways to reach it, best first. */
	targets: Target[];
}

const CPU: Target = { api: 'cpu' };
const VENDOR_NAMES: Record<Vendor, string> = { nvidia: 'NVIDIA GPU', intel: 'Intel GPU', amd: 'AMD GPU' };
const PCI_VENDORS: Record<string, Vendor> = { '0x10de': 'nvidia', '0x8086': 'intel', '0x1002': 'amd' };
const PROBE_SIZE = { width: 1280, height: 720 };

/** The cards Linux has, in its order. */
async function renderNodes(): Promise<RenderNode[]> {
	const names = await readdir('/dev/dri').catch(() => []);
	return Promise.all(
		names
			.filter((n) => /^renderD\d+$/.test(n))
			.sort()
			.map(async (n) => {
				const id = await readFile(`/sys/class/drm/${n}/device/vendor`, 'utf8').catch(() => '');
				return { path: `/dev/dri/${n}`, vendor: PCI_VENDORS[id.trim()] ?? null };
			})
	);
}

/** The cards to try, in order: NVIDIA, then Intel, then AMD. */
export function cardsToTry(choice: HwChoice, platform: NodeJS.Platform, nodes: readonly RenderNode[]): Card[] {
	const cards: Card[] = [{ vendor: 'nvidia', targets: [{ api: 'nvenc', platform }] }];
	if (platform === 'win32') cards.push({ vendor: 'intel', targets: [{ api: 'qsv', platform }] }, { vendor: 'amd', targets: [{ api: 'amf', platform }] });
	else {
		// A card of an unknown make is tried both ways.
		for (const { path: device, vendor } of nodes)
			if (vendor === 'intel' || vendor === null)
				cards.push({
					vendor: 'intel',
					targets: [
						{ api: 'qsv', device, platform },
						{ api: 'vaapi', device, platform },
					],
				});
		for (const { path: device, vendor } of nodes)
			if (vendor === 'amd' || vendor === null) cards.push({ vendor: 'amd', targets: [{ api: 'vaapi', device, platform }] });
	}
	return choice === 'auto' ? cards : cards.filter((c) => c.vendor === choice);
}

interface Found {
	gpu: string | null;
	targets: Partial<Record<Codec, Target>>;
}

export interface Picked extends EncoderCheck {
	target: Target;
}

/** Knows which encoders work on this computer. What FFmpeg was built with says nothing about the card, so each is tried for real. */
export class Encoders {
	private found: Promise<Found> | null = null;
	private readonly sizes = new Map<string, Promise<boolean>>();

	constructor(
		private readonly ffmpeg: string,
		private readonly choice: HwChoice,
		private readonly system: { run: Run; platform: NodeJS.Platform; nodes: () => Promise<RenderNode[]> } = {
			run,
			platform: process.platform,
			nodes: renderNodes,
		}
	) {}

	/** Looks for a card, once. */
	ready(): Promise<Found> {
		return (this.found ??= this.detect());
	}

	async info(): Promise<EncoderInfo> {
		const { gpu, targets } = await this.ready();
		const codecs = CODECS.map((codec) => {
			const target = targets[codec] ?? CPU;
			return [codec, { encoder: encoderName(codec, target.api)!, hardware: target.api !== 'cpu' }] as const;
		});
		return { gpu, codecs: Object.fromEntries(codecs) as EncoderInfo['codecs'] };
	}

	/** The encoder for a picture of this size: the card's, unless it can't. Cards have limits, such as H.264 up to 4096 pixels wide. */
	async pick(codec: Codec, size: Size, bitDepth: number): Promise<Picked> {
		const { gpu, targets } = await this.ready();
		const name = CODEC_NAMES[codec];
		const target = targets[codec];
		if (!gpu) return this.cpu(codec, this.choice === 'cpu' ? 'The graphics card is turned off (HWACCEL=cpu)' : 'No supported graphics card was found');
		if (codec === 'h266') return this.cpu(codec, 'H.266 always uses the CPU, which is slow');
		if (!target) return this.cpu(codec, `${gpu} can’t encode ${name}`);
		if (!(await this.fits(codec, target, size, bitDepth))) return this.cpu(codec, `${gpu} can’t encode ${name} at ${size.width}×${size.height}`);
		const encoder = encoderName(codec, target.api)!;
		return { target, encoder, hardware: true, label: `${gpu} (${encoder})`, note: null };
	}

	cpu(codec: Codec, note: string | null): Picked {
		const encoder = encoderName(codec, 'cpu')!;
		return { target: CPU, encoder, hardware: false, label: `CPU (${encoder})`, note };
	}

	private fits(codec: Codec, target: Target, size: Size, bitDepth: number): Promise<boolean> {
		const key = `${codec} ${size.width}x${size.height} ${bitDepth}`;
		let result = this.sizes.get(key);
		if (!result) {
			if (this.sizes.size > 500) this.sizes.clear();
			result = this.works(codec, target, size, bitDepth).then((error) => error === null);
			this.sizes.set(key, result);
		}
		return result;
	}

	/** Null when it works, else what went wrong. */
	private async works(codec: Codec, target: Target, size: Size, bitDepth = 8): Promise<string | null> {
		try {
			await this.system.run(this.ffmpeg, encoderTestArgs(codec, target, size, bitDepth), { timeoutMs: 30_000 });
			return null;
		} catch (err) {
			return reason(err);
		}
	}

	private async detect(): Promise<Found> {
		const cards = this.choice === 'cpu' ? [] : cardsToTry(this.choice, this.system.platform, await this.system.nodes());
		for (const card of cards) {
			const errors: string[] = [];
			const results = await Promise.all(
				CODECS.filter((codec) => encoderName(codec, card.targets[0]!.api)).map(async (codec) => {
					for (const target of card.targets) {
						const error = await this.works(codec, target, PROBE_SIZE);
						if (error === null) return [codec, target] as const;
						errors.push(error);
					}
					return null;
				})
			);
			const working = results.filter((r) => r !== null);
			if (working.length) {
				const gpu = await this.cardName(card.vendor);
				log.log(`Using ${gpu}: ${working.map(([codec, target]) => encoderName(codec, target.api)).join(', ')}.`);
				return { gpu, targets: Object.fromEntries(working) };
			}
			log.log(`No ${VENDOR_NAMES[card.vendor]} here: ${errors[0]}`);
		}
		log.log('Encoding on the CPU.');
		return { gpu: null, targets: {} };
	}

	private async cardName(vendor: Vendor): Promise<string> {
		if (vendor === 'nvidia') {
			const names = await this.system.run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], { timeoutMs: 5000 }).catch(() => null);
			const first = names?.toString('utf8').split('\n')[0]?.trim();
			if (first) return first;
		}
		return VENDOR_NAMES[vendor];
	}
}
