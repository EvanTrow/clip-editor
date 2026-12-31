/** The mixed audio track's bitrate. */
export const AUDIO_KBPS = 192;
/** What the container adds: an index entry for every frame of picture and sound. */
const OVERHEAD_KBPS = 12;
export const MIN_VIDEO_KBPS = 100;
export const MAX_VIDEO_KBPS = 400_000;
/** Below this many bits per pixel a clip looks clearly blocky, even with the newer codecs. */
const POOR_BITS_PER_PIXEL = 0.012;
/** Encoders miss the bitrate by a few percent, mostly upwards. For a size someone typed, land under it rather than over. */
const SIZE_MARGIN = 0.96;

/** A megabyte here is 1,000,000 bytes, so a file for a "10 MB" limit fits whichever way the limit is counted. */
const MB = 1_000_000;

const clampKbps = (kbps: number) => Math.round(Math.min(MAX_VIDEO_KBPS, Math.max(MIN_VIDEO_KBPS, kbps)));
const extraKbps = (hasAudio: boolean) => OVERHEAD_KBPS + (hasAudio ? AUDIO_KBPS : 0);

/** The estimated size in MB of a clip at a video bitrate. */
export const sizeForBitrate = (videoKbps: number, seconds: number, hasAudio: boolean) =>
	((videoKbps + extraKbps(hasAudio)) * 1000 * Math.max(0, seconds)) / 8 / MB;

/** The video bitrate that makes a clip a given size in MB, within what encoders accept. */
export function bitrateForSize(megabytes: number, seconds: number, hasAudio: boolean): number {
	if (seconds <= 0) return MIN_VIDEO_KBPS;
	return clampKbps((megabytes * MB * 8) / 1000 / seconds - extraKbps(hasAudio));
}

export interface Rate {
	/** The one that was typed last. It stays put when the length of the clip changes; the other follows. */
	mode: 'bitrate' | 'size';
	videoKbps: number;
	targetMB: number;
}

/** Both sides of the bitrate and size pair for a clip, worked out from the one that was typed. */
export function linkedRate(rate: Rate, seconds: number, hasAudio: boolean): { videoKbps: number; sizeMB: number; tooSmall: boolean } {
	if (rate.mode === 'bitrate') return { videoKbps: rate.videoKbps, sizeMB: sizeForBitrate(rate.videoKbps, seconds, hasAudio), tooSmall: false };
	const videoKbps = bitrateForSize(rate.targetMB, seconds, hasAudio);
	return { videoKbps, sizeMB: rate.targetMB, tooSmall: sizeForBitrate(videoKbps, seconds, hasAudio) > rate.targetMB * 1.005 };
}

/** What the encoder is asked for. */
export const encoderKbps = (videoKbps: number, mode: Rate['mode']) =>
	mode === 'size' ? Math.max(MIN_VIDEO_KBPS, Math.round(videoKbps * SIZE_MARGIN)) : videoKbps;

export const looksPoor = (videoKbps: number, width: number, height: number, fps: number) =>
	width * height * fps > 0 && (videoKbps * 1000) / (width * height * fps) < POOR_BITS_PER_PIXEL;
