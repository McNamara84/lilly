import data from './changelog.json';

export interface Release {
	version: string;
	title: string;
	/** Calendar date in the form YYYY-MM-DD. */
	date: string;
	summary: string;
	notes: string[];
}

const isText = (value: unknown): value is string =>
	typeof value === 'string' && value.trim() !== '';

function isCalendarDate(value: unknown): value is string {
	if (!isText(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Return the usable releases, newest first. Broken entries never reach the pages. */
export function parseReleases(source: unknown): Release[] {
	if (!Array.isArray(source)) return [];
	const releases = new Map<string, Release>();
	for (const entry of source) {
		const { version, title, date, summary, notes } = (entry ?? {}) as Record<string, unknown>;
		if (!isText(version) || !isText(title) || !isText(summary) || !isCalendarDate(date)) continue;
		if (releases.has(version)) continue;
		releases.set(version, {
			version,
			title,
			date,
			summary,
			notes: Array.isArray(notes) ? notes.filter(isText) : []
		});
	}
	return [...releases.values()].sort((left, right) => right.date.localeCompare(left.date));
}

/** The only source of release information for public and signed-in pages. */
export const releases = parseReleases(data);

/** Today's calendar date where LILLY's releases are dated. */
export function releaseDay(now = new Date()): string {
	return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

export function formatReleaseDate(date: string): string {
	return new Date(`${date}T00:00:00Z`).toLocaleDateString('de-DE', {
		dateStyle: 'long',
		timeZone: 'UTC'
	});
}
