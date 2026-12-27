import type { CollectionEntry } from '#lib/api/collection.js';
import type { EditionSummary, Issue, IssueEdition, Novel, Series } from '#lib/api/series.js';
import type { OfflineSnapshot } from '#lib/offline/types.js';
import { entry, issue, series, snapshot } from './offline';

const [first, second, third]: EditionSummary[] = ['1', '2', '3'].map((key, index) => ({
	id: 51 + index,
	key,
	name: `${key}. Auflage`,
	is_main: index === 0,
	is_only: false
}));

export const sinclair: Series = {
	...series,
	id: 50,
	name: 'John Sinclair',
	slug: 'john-sinclair',
	active_editions: [first, second, third].map(({ key, name, is_main }) => ({
		key,
		name,
		is_main,
		identification: key === '2' ? 'grüner Rand' : null
	}))
};

const skulls: Novel = { id: 1, title: 'Die teuflischen Schädel' };
const dragons: Novel = { id: 2, title: 'Das Drachenpaar' };
const murderer: Novel = { id: 3, title: 'Der Mörder mit dem Januskopf' };

function sinclairIssue(
	id: number,
	edition: EditionSummary,
	issue_number: number,
	novels: Novel[],
	issue_number_end: number | null = null
): Issue {
	const title = novels.map((novel) => novel.title).join(' / ');
	return {
		...issue,
		id,
		series_id: sinclair.id,
		edition,
		issue_number,
		issue_number_end,
		title,
		novels,
		cover_local_path: `/media/covers/series-50/${id}.png`,
		cover_edition: edition === first ? null : first.name
	};
}

function withEditions(issues: Issue[]): Issue[] {
	const shares = (left: Issue, right: Issue) =>
		left.novels!.some((novel) => right.novels!.some((other) => other.id === novel.id));
	return issues.map((current) => ({
		...current,
		editions: issues
			.filter((other) => shares(current, other))
			.map((other): IssueEdition => ({
				issue_id: other.id,
				edition: other.edition!,
				identification: other.edition === second ? 'grüner Rand' : null,
				issue_number: other.issue_number,
				issue_number_end: other.issue_number_end!,
				novel_ids: other.novels!.map((novel) => novel.id)
			}))
	}));
}

/**
 * The skulls exist in two editions. The double issue of the second edition contains the dragons,
 * which the main edition also has, and the murderer, which only later editions have.
 */
export const [firstSkulls, firstDragons, secondSkulls, secondDouble, thirdSkulls, thirdMurderer] =
	withEditions([
		sinclairIssue(501, first, 58, [skulls]),
		sinclairIssue(502, first, 59, [dragons]),
		sinclairIssue(601, second, 12, [skulls]),
		sinclairIssue(602, second, 13, [dragons, murderer], 14),
		sinclairIssue(701, third, 7, [skulls]),
		sinclairIssue(702, third, 8, [murderer])
	]);

export const sinclairIssues: Issue[] = [
	firstSkulls,
	firstDragons,
	secondSkulls,
	secondDouble,
	thirdSkulls,
	thirdMurderer
];

export function sinclairEntry(
	id: number,
	from: Issue,
	overrides: Partial<CollectionEntry> = {}
): CollectionEntry {
	return {
		...entry,
		id,
		issue_id: from.id,
		edition: from.edition,
		edition_specified: true,
		issue_number: from.issue_number,
		issue_number_end: from.issue_number_end,
		title: from.title,
		novels: from.novels,
		series_id: sinclair.id,
		series_name: sinclair.name,
		series_slug: sinclair.slug,
		cover_local_path: from.cover_local_path,
		cover_edition: from.cover_edition,
		...overrides
	};
}

export function sinclairSnapshot(
	userId: number,
	collection_entries: CollectionEntry[] = []
): OfflineSnapshot {
	return {
		...snapshot(userId),
		series: [sinclair],
		issues: sinclairIssues,
		collection_entries
	};
}
