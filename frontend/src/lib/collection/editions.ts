import type {
	AddCollectionEntryRequest,
	CollectionEntry,
	CollectionStatus,
	UpdateCollectionEntryRequest
} from '#lib/api/collection.js';
import type { EditionSummary, Issue, IssueEdition, Novel } from '#lib/api/series.js';

/** The issue of a certain edition. `any` is an unknown edition of a copy or an open wish. */
export type EditionChoice = number | 'any';

/** Every series has an edition with this key. */
export const MAIN_EDITION_KEY = '1';

interface NumberedIssue {
	issue_number: number;
	issue_number_end?: number | null;
}

/** A double issue carries two numbers, for example `4/5`. */
export function issueNumberLabel({ issue_number, issue_number_end }: NumberedIssue): string {
	if (!issue_number_end) return String(issue_number);
	return `${issue_number}${issue_number_end === issue_number + 1 ? '/' : '–'}${issue_number_end}`;
}

/** Note for a cover that stands in for the missing cover of another edition. */
export function coverEditionNote(cover_edition: string | null | undefined): string | null {
	return cover_edition ? `Cover der ${cover_edition}` : null;
}

export function uncertainEditionLabel(status: CollectionStatus): string {
	return status === 'wanted' ? 'Jede Auflage' : 'Auflage unbekannt';
}

/** Null if the series has only one edition, or the edition is not published. */
export function editionLabel(
	item: { edition?: EditionSummary | null; edition_specified?: boolean | null },
	status: CollectionStatus
): string | null {
	if (!item.edition || item.edition.is_only || status === 'missing') return null;
	return item.edition_specified === false ? uncertainEditionLabel(status) : item.edition.name;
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
