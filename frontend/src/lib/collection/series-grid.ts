import type { CollectionEntry, CollectionStatus } from '#lib/api/collection.js';
import type { Issue } from '#lib/api/series.js';
import {
	containsNovels,
	fulfilsWish,
	indexEntriesByNovel,
	isCopy,
	isCopyOfIssue,
	isWishForIssue
} from './editions.js';

/** `other_edition`: all novels are there, but not as a copy that certainly is this issue. */
export type SeriesGridStatus = CollectionStatus | 'other_edition';

export interface SeriesGridItem {
	issue: Issue;
	status: SeriesGridStatus;
	/** Entry that the editor opens; null starts a new one. */
	entry: CollectionEntry | null;
	/** All novels are there in another edition, or in copies of unknown edition. */
	owned_elsewhere: boolean;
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

function buildSeriesGridItem(issue: Issue, related: readonly CollectionEntry[]): SeriesGridItem {
	const ownCopy = effectiveCollectionEntry(related.filter((entry) => isCopyOfIssue(entry, issue)));
	if (ownCopy) return { issue, status: ownCopy.status, entry: ownCopy, owned_elsewhere: false };

	const copies = related.filter(isCopy);
	const uncertainCopy = copies.find((entry) => entry.issue_id === issue.id) ?? null;
	const owned_elsewhere =
		uncertainCopy !== null ||
		containsNovels(
			copies.flatMap((entry) => entry.novels ?? []),
			issue.novels
		);
	const ownWish = related.find((entry) => isWishForIssue(entry, issue));
	if (ownWish) return { issue, status: 'wanted', entry: ownWish, owned_elsewhere };
	if (owned_elsewhere) {
		return { issue, status: 'other_edition', entry: uncertainCopy, owned_elsewhere };
	}

	// The main edition stands for the whole series, so a wish for another edition counts there too.
	const isMain = issue.edition?.is_main !== false;
	const wish = effectiveCollectionEntry(
		related.filter((entry) => entry.status === 'wanted' && (isMain || fulfilsWish(issue, entry)))
	);
	return { issue, status: wish ? 'wanted' : 'missing', entry: wish, owned_elsewhere };
}

/** Every issue shows whether it is there itself, and otherwise what is known about its novels. */
export function buildSeriesGridItems(
	issues: readonly Issue[],
	entries: readonly CollectionEntry[]
): SeriesGridItem[] {
	const relatedEntries = indexEntriesByNovel(entries);
	return [...issues]
		.sort((left, right) => left.issue_number - right.issue_number || left.id - right.id)
		.map((issue) => buildSeriesGridItem(issue, relatedEntries(issue)));
}

export const COLLECTION_STATUS_PRESENTATION = {
	owned: { label: 'Vorhanden', abbreviation: 'V' },
	duplicate: { label: 'Doppelt/Tauschbar', abbreviation: 'D' },
	other_edition: { label: 'Nur in anderer oder unbekannter Auflage', abbreviation: 'A' },
	wanted: { label: 'Gesucht', abbreviation: 'G' },
	missing: { label: 'Fehlend', abbreviation: 'F' }
} as const satisfies Record<SeriesGridStatus, { label: string; abbreviation: string }>;
