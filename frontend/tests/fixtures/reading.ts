import { tick } from 'svelte';
import type { Novel } from '../../src/lib/api/series';
import type {
	NovelReadingStatus,
	ReadingStatus,
	SeriesReadingProgress
} from '../../src/lib/api/reading';

export function readingProgress(
	overrides: Partial<SeriesReadingProgress> = {}
): SeriesReadingProgress {
	return {
		series_id: 1,
		series_name: 'Maddrax',
		series_slug: 'maddrax',
		read_count: 1,
		published_count: 4,
		progress_percent: 25,
		...overrides
	};
}

export function readingStatus(
	novelId: number,
	status: ReadingStatus,
	progress: Partial<SeriesReadingProgress> = {}
): NovelReadingStatus {
	return {
		novel_id: novelId,
		status,
		read_at: status === 'read' ? '2026-12-26T10:00:00' : null,
		series_progress: [readingProgress(progress)]
	};
}

/** Novels of an issue. Their IDs differ from the issue ID, so that a mix-up is noticed. */
export function novelsOf(issueId: number, ...titles: string[]): Novel[] {
	return (titles.length > 0 ? titles : ['Dunkle Zukunft']).map((title, index) => ({
		id: issueId * 100 + index + 1,
		title
	}));
}

/** Lets already resolved requests and the resulting Svelte updates finish. */
export async function settle() {
	await new Promise((resolve) => setTimeout(resolve));
	await tick();
}
