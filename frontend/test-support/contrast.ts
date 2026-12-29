/** Red, green and blue from 0 to 255, alpha from 0 to 1. */
export type Rgba = readonly [number, number, number, number];

/** What the eye sees when `top` lies on `below`. */
export function blend(top: Rgba, below: Rgba): Rgba {
	const alpha = top[3] + below[3] * (1 - top[3]);
	if (alpha === 0) return [0, 0, 0, 0];
	const channel = (index: 0 | 1 | 2) =>
		(top[index] * top[3] + below[index] * below[3] * (1 - top[3])) / alpha;
	return [channel(0), channel(1), channel(2), alpha];
}

/** The ratio of WCAG 2.1 for two opaque colours, from 1 to 21. */
export function contrastRatio(first: Rgba, second: Rgba): number {
	const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b);
	return (lighter + 0.05) / (darker + 0.05);
}

function luminance([red, green, blue]: Rgba): number {
	return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function linear(channel: number): number {
	const value = channel / 255;
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}
