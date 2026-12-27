import type { CollectionEntry, CollectionStatus } from '#lib/api/collection.js';
import type { Issue, Novel } from '#lib/api/series.js';

export interface SeriesGridItem {
	issue: Issue;
	status: CollectionStatus;
	entry: CollectionEntry | null;
}

const STATUS_PRIORITY: Record<CollectionStatus, number> = {
	duplicate: 3,
	owned: 2,
	wanted: 1,
	missing: 0
};

export function effectiveCollectionEntry(
	entries: readonly CollectionEntry[]
): CollectionEntry | null {
	return (
		entries
			.filter((entry) => entry.status !== 'missing')
			.sort(
				(left, right) =>
					STATUS_PRIORITY[right.status] - STATUS_PRIORITY[left.status] || left.id - right.id
			)[0] ?? null
	);
}

/** The issue itself also counts, because entries stored earlier can lack their novels. */
function contentKeys(issueId: number, novels: readonly Novel[] = []): string[] {
	return [`issue:${issueId}`, ...novels.map((novel) => `novel:${novel.id}`)];
}

/** Every issue shows the best entry for one of its novels, in whatever edition. */
export function buildSeriesGridItems(
	issues: readonly Issue[],
	entries: readonly CollectionEntry[]
): SeriesGridItem[] {
	const byContent = new Map<string, CollectionEntry[]>();
	for (const entry of entries) {
		for (const key of contentKeys(entry.issue_id, entry.novels)) {
			const existing = byContent.get(key);
			if (existing) existing.push(entry);
			else byContent.set(key, [entry]);
		}
	}

	return [...issues]
		.sort((left, right) => left.issue_number - right.issue_number || left.id - right.id)
		.map((issue) => {
			const entry = effectiveCollectionEntry(
				contentKeys(issue.id, issue.novels).flatMap((key) => byContent.get(key) ?? [])
			);
			return {
				issue,
				entry,
				status: entry?.status ?? 'missing'
			};
		});
}

export const COLLECTION_STATUS_PRESENTATION = {
	owned: { label: 'Vorhanden', abbreviation: 'V' },
	duplicate: { label: 'Doppelt/Tauschbar', abbreviation: 'D' },
	wanted: { label: 'Gesucht', abbreviation: 'G' },
	missing: { label: 'Fehlend', abbreviation: 'F' }
} as const satisfies Record<CollectionStatus, { label: string; abbreviation: string }>;
