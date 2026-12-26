import type {
	IssueComment,
	IssueRating,
	PaginatedIssueComments
} from '../../src/lib/api/issue-reviews';

export function issueRating(overrides: Partial<IssueRating> = {}): IssueRating {
	return { issue_id: 42, count: 0, average: null, my_score: null, ...overrides };
}

export function issueComment(overrides: Partial<IssueComment> = {}): IssueComment {
	return {
		id: 1,
		issue_id: 42,
		author: { id: 7, display_name: 'Mira Muster', avatar_url: null },
		is_mine: false,
		content: 'Spannend!',
		created_at: '2026-12-26T10:00:00',
		edited_at: null,
		...overrides
	};
}

export function commentPage(
	data: IssueComment[] = [],
	overrides: Partial<PaginatedIssueComments> = {}
): PaginatedIssueComments {
	return { data, page: 1, per_page: 20, total: data.length, ...overrides };
}
