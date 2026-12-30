import type {
	AddCollectionEntryRequest,
	CollectionEntry,
	CollectionStatus,
	UpdateCollectionEntryRequest
} from '#lib/api/collection.js';
import type {
	EditionSummary,
	Issue,
	IssueEdition,
	Novel,
	Series,
	SeriesEdition
} from '#lib/api/series.js';

/** The issue of a certain edition. `any` is an unknown edition of a copy or an open wish. */
export type EditionChoice = number | 'any';

/** Every series has an edition with this key. */
export const MAIN_EDITION_KEY = '1';

/** Stands for the only edition while the offline catalogue does not know any. */
const MAIN_EDITION: SeriesEdition = {
	key: MAIN_EDITION_KEY,
	name: `${MAIN_EDITION_KEY}. Auflage`,
	is_main: true,
	identification: null
};

export function activeEditions(series: Pick<Series, 'active_editions'>): SeriesEdition[] {
	return series.active_editions?.length ? series.active_editions : [MAIN_EDITION];
}

/** The edition that an address names, by default the main edition. Null if it is not available. */
export function findEdition(
	series: Pick<Series, 'active_editions'>,
	key: string | null
): SeriesEdition | null {
	return (
		activeEditions(series).find((edition) =>
			key === null ? edition.is_main : edition.key === key
		) ?? null
	);
}

/** Value of the `edition` parameter. The main edition is the default and needs none. */
export function editionParameter(
	edition: Pick<SeriesEdition, 'key' | 'is_main'>
): string | undefined {
	return edition.is_main ? undefined : edition.key;
}

interface NumberedIssue {
	issue_number: number;
	issue_number_end?: number | null;
}

/** A double issue carries two numbers, for example `4/5`. */
export function issueNumberLabel({ issue_number, issue_number_end }: NumberedIssue): string {
	if (!issue_number_end) return String(issue_number);
	return `${issue_number}${issue_number_end === issue_number + 1 ? '/' : '–'}${issue_number_end}`;
}

/** A double issue has both of its numbers. */
export function hasIssueNumber(issue: NumberedIssue, issue_number: number): boolean {
	return (
		issue_number >= issue.issue_number &&
		issue_number <= (issue.issue_number_end ?? issue.issue_number)
	);
}

/** Note for a cover that stands in for a missing one: `1. Auflage` or `Gespenster-Krimi 66`. */
export function coverEditionNote(cover_edition: string | null | undefined): string | null {
	return cover_edition ? `Cover: ${cover_edition}` : null;
}

export function uncertainEditionLabel(status: CollectionStatus): string {
	return status === 'wanted' ? 'Jede Auflage' : 'Auflage unbekannt';
}

/** Null if the series has only one edition, or the edition is not published. */
export function editionLabel(
	item: { edition?: EditionSummary | null; edition_specified?: boolean | null },
	status: CollectionStatus
): string | null {
	if (!item.edition || item.edition.is_only) return null;
	return item.edition_specified === false && status !== 'missing'
		? uncertainEditionLabel(status)
		: item.edition.name;
}

/**
 * Like `editionLabel`, for lists that show the number of an issue. Every edition counts on its own,
 * so an entry without a certain edition also names the one that its number belongs to.
 */
export function numberedEditionLabel(
	item: { edition?: EditionSummary | null; edition_specified?: boolean | null },
	status: CollectionStatus
): string | null {
	const label = editionLabel(item, status);
	return label && label !== item.edition?.name ? `${label} (Nr. der ${item.edition?.name})` : label;
}

export function editionOptionLabel(option: IssueEdition): string {
	const issue = `${option.edition.name}, Band ${issueNumberLabel(option)}`;
	return option.identification ? `${issue}, ${option.identification}` : issue;
}

export function haveCommonNovel(
	left: readonly Novel[] | undefined,
	right: readonly Novel[] | undefined
): boolean {
	return !!left?.some((novel) => right?.some((other) => other.id === novel.id));
}

export function containsNovels(
	given: readonly Novel[] | undefined,
	needed: readonly Novel[] | undefined
): boolean {
	return !!needed?.length && needed.every((novel) => given?.some((other) => other.id === novel.id));
}

export function isCopy(entry: Pick<CollectionEntry, 'status'>): boolean {
	return entry.status === 'owned' || entry.status === 'duplicate';
}

/** Whether an entry certainly belongs to its edition, which a single edition always does. */
function hasCertainEdition(entry: CollectionEntry): boolean {
	return entry.edition_specified !== false || !!entry.edition?.is_only;
}

/** Neither copies of other editions nor those of unknown edition are copies of this issue. */
export function isCopyOfIssue(entry: CollectionEntry, issue: Pick<Issue, 'id'>): boolean {
	return isCopy(entry) && entry.issue_id === issue.id && hasCertainEdition(entry);
}

export function isWishForIssue(entry: CollectionEntry, issue: Pick<Issue, 'id'>): boolean {
	return entry.status === 'wanted' && entry.issue_id === issue.id && hasCertainEdition(entry);
}

/** Whether a copy of the issue would suit the wish. Trades follow the same rule. */
export function fulfilsWish(issue: Pick<Issue, 'id' | 'novels'>, wish: CollectionEntry): boolean {
	return (
		wish.status === 'wanted' &&
		(wish.issue_id === issue.id ||
			(!hasCertainEdition(wish) && containsNovels(issue.novels, wish.novels)))
	);
}

/** Finds the entries for the novels of many issues, in whatever edition. */
export function indexEntriesByNovel(
	entries: readonly CollectionEntry[]
): (issue: Pick<Issue, 'id' | 'novels'>) => CollectionEntry[] {
	// The issue itself also counts, because entries stored earlier can lack their novels.
	const contentKeys = (issueId: number, novels: readonly Novel[] = []) => [
		`issue:${issueId}`,
		...novels.map((novel) => `novel:${novel.id}`)
	];
	const byContent = new Map<string, CollectionEntry[]>();
	for (const entry of entries) {
		for (const key of contentKeys(entry.issue_id, entry.novels)) {
			const existing = byContent.get(key);
			if (existing) existing.push(entry);
			else byContent.set(key, [entry]);
		}
	}
	return (issue) => [
		...new Set(contentKeys(issue.id, issue.novels).flatMap((key) => byContent.get(key) ?? []))
	];
}

/** Entries for the novels of an issue, in whatever edition. */
export function entriesForNovels(
	entries: readonly CollectionEntry[],
	issue: Pick<Issue, 'id' | 'novels'>
): CollectionEntry[] {
	return entries.filter(
		(entry) => entry.issue_id === issue.id || haveCommonNovel(entry.novels, issue.novels)
	);
}

/**
 * Editions that the editor offers for an issue, or none if there is nothing to choose. An entry can
 * only move to an issue with one of its novels. Its own issue stays available even if that edition
 * is no longer active.
 */
export function editionOptions(issue: Issue, entry: CollectionEntry | null): IssueEdition[] {
	const editions = issue.editions ?? [];
	if (editions.length === 0) return [];
	const novels = entry?.novels;
	const options = novels
		? editions.filter((option) => novels.some((novel) => option.novel_ids.includes(novel.id)))
		: [...editions];
	if (entry?.edition && !options.some((option) => option.issue_id === entry.issue_id)) {
		options.push({
			issue_id: entry.issue_id,
			edition: entry.edition,
			identification: null,
			issue_number: entry.issue_number,
			issue_number_end: entry.issue_number_end ?? null,
			novel_ids: entry.novels?.map((novel) => novel.id) ?? []
		});
	}
	return options;
}

/** Choice before the user changes anything. A new wish accepts any edition. */
export function initialEditionChoice(
	issue: Issue,
	entry: CollectionEntry | null,
	status: CollectionStatus
): EditionChoice {
	if (entry) return entry.edition_specified === false ? 'any' : entry.issue_id;
	return status === 'wanted' ? 'any' : issue.id;
}

export function newEntryEdition(
	issue: Issue,
	choice: EditionChoice
): Pick<AddCollectionEntryRequest, 'issue_id' | 'edition_specified'> {
	if (!issue.editions?.length) return { issue_id: issue.id };
	return {
		issue_id: choice === 'any' ? issue.id : choice,
		edition_specified: choice !== 'any'
	};
}

/** Empty if the choice stays the same, so that other changes never touch the edition. */
export function changedEntryEdition(
	issue: Issue,
	entry: CollectionEntry,
	choice: EditionChoice
): Pick<UpdateCollectionEntryRequest, 'issue_id' | 'edition_specified'> {
	if (choice === initialEditionChoice(issue, entry, entry.status)) return {};
	return choice === 'any'
		? { edition_specified: false }
		: { issue_id: choice, edition_specified: true };
}
