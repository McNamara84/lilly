const SKIPPED_WORDS = new Set(['der', 'die', 'das', 'des', 'dem', 'den', 'und', 'von']);

/**
 * Short typographic stand-in for a missing series logo: the initials of the main title without
 * articles and subtitle. Numbers stay complete because their first digit identifies nothing.
 */
export function seriesMonogram(name: string): string {
	const [mainTitle] = name.split(/\s+[–—-]\s+/, 1);
	const words = mainTitle.match(/[\p{L}\p{N}]+/gu) ?? [];
	const significant = words.filter((word) => !SKIPPED_WORDS.has(word.toLowerCase()));
	return (significant.length > 0 ? significant : words)
		.slice(0, 3)
		.map((word) => (/^\d+$/.test(word) ? word : [...word][0].toUpperCase()))
		.join('');
}
