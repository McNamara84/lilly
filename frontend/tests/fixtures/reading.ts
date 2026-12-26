import { tick } from 'svelte';
import type {
	IssueReadingStatus,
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
	issueId: number,
	status: ReadingStatus,
	progress: Partial<SeriesReadingProgress> = {}
): IssueReadingStatus {
	return {
		issue_id: issueId,
		status,
		read_at: status === 'read' ? '2026-12-26T10:00:00' : null,
		series_progress: readingProgress(progress)
	};
}

/** Lets already resolved requests and the resulting Svelte updates finish. */
export async function settle() {
	await new Promise((resolve) => setTimeout(resolve));
	await tick();
}
