/** `1:05.25`, with hundredths, or with hours when there are any. */
export function formatTime(seconds: number): string {
	const hundredths = Math.max(0, Math.round(seconds * 100));
	const pad = (n: number) => String(n).padStart(2, '0');
	const s = Math.floor(hundredths / 100);
	const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
	return `${h ? `${h}:${pad(m)}` : m}:${pad(s % 60)}.${pad(hundredths % 100)}`;
}

/** Sizes in MB count 1,000,000 bytes, like the size field does. */
export function formatMB(megabytes: number): string {
	if (megabytes >= 1000) return `${(megabytes / 1000).toFixed(2)} GB`;
	return `${megabytes.toFixed(megabytes < 10 ? 2 : megabytes < 100 ? 1 : 0)} MB`;
}

/** A number for a text field: no needless zeros. */
export const formatNumber = (n: number, digits = 2) => String(Number(n.toFixed(digits)));

/** Seconds between the timeline's marks: round numbers, with room for the labels. */
export function tickStep(duration: number, width: number): number {
	const least = (duration * 80) / Math.max(1, width);
	return [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].find((s) => s >= least) ?? 3600;
}
