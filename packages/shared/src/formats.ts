export const FORMATS = ['mp4', 'mkv', 'mov', 'webm', 'webp'] as const;
export type Format = (typeof FORMATS)[number];

export const CODECS = ['h264', 'h265', 'h266', 'av1'] as const;
export type Codec = (typeof CODECS)[number];

export const FORMAT_NAMES: Record<Format, string> = { mp4: 'MP4', mkv: 'MKV', mov: 'MOV', webm: 'WebM', webp: 'Animated WebP' };
export const CODEC_NAMES: Record<Codec, string> = { h264: 'H.264', h265: 'H.265', h266: 'H.266', av1: 'AV1' };

/** What each container holds. An animated WebP is a picture: it has no video codec to choose, and no sound. */
const ALLOWED: Record<Format, readonly Codec[]> = {
	mp4: ['h264', 'h265', 'h266', 'av1'],
	mkv: ['h264', 'h265', 'h266', 'av1'],
	mov: ['h264', 'h265', 'h266'],
	webm: ['av1'],
	webp: [],
};

export const hasVideoCodec = (format: Format) => format !== 'webp';
export const audioCodec = (format: Format): 'aac' | 'opus' | null => (format === 'webp' ? null : format === 'webm' ? 'opus' : 'aac');

/** Why a codec can't go in a container; null when it can. */
export function codecProblem(format: Format, codec: Codec): string | null {
	if (ALLOWED[format].includes(codec)) return null;
	if (format === 'webp') return 'Animated WebP has no video codec';
	return `${FORMAT_NAMES[format]} can’t hold ${CODEC_NAMES[codec]}`;
}

/** The codec to use when the container changes: the same one when it fits, else H.265, else whatever does. */
export function codecFor(format: Format, wanted: Codec): Codec {
	const allowed = ALLOWED[format];
	return allowed.length === 0 || allowed.includes(wanted) ? wanted : allowed.includes('h265') ? 'h265' : allowed[0]!;
}
