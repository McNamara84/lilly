const API_BASE = '/api/v1';

/** Star ratings of one issue by active members. */
export interface IssueRating {
	issue_id: number;
	count: number;
	/** One decimal place; null while there is no rating. */
	average: number | null;
	/** Null without an own rating and for visitors. */
	my_score: number | null;
}

export interface IssueComment {
	id: number;
	issue_id: number;
	/** Null while the profile of the author is private. */
	author: { id: number; display_name: string; avatar_url: string | null } | null;
	is_mine: boolean;
	/** Plain text; never render it as markup. */
	content: string;
	/** UTC without a time zone suffix. */
	created_at: string;
	/** UTC without a time zone suffix; null for an unchanged comment. */
	edited_at: string | null;
}

export interface PaginatedIssueComments {
	data: IssueComment[];
	page: number;
	per_page: number;
	total: number;
}

async function send(path: string, method = 'GET', body?: unknown): Promise<Response> {
	const response = await fetch(`${API_BASE}${path}`, {
		method,
		credentials: 'same-origin',
		...(body === undefined
			? {}
			: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
	});
	if (!response.ok) {
		const error = await response.json().catch(() => null);
		throw new Error(typeof error?.error === 'string' ? error.error : 'Ein Fehler ist aufgetreten.');
	}
	return response;
}

export async function fetchIssueRating(issueId: number): Promise<IssueRating> {
	return (await send(`/issues/${issueId}/rating`)).json();
}

export async function rateIssue(issueId: number, score: number): Promise<IssueRating> {
	return (await send(`/me/issue-ratings/${issueId}`, 'PUT', { score })).json();
}

export async function withdrawIssueRating(issueId: number): Promise<IssueRating> {
	return (await send(`/me/issue-ratings/${issueId}`, 'DELETE')).json();
}

export async function fetchIssueComments(
	issueId: number,
	page: number,
	perPage: number
): Promise<PaginatedIssueComments> {
	const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
	return (await send(`/issues/${issueId}/comments?${query}`)).json();
}

/** Repeating a request with the same key returns the comment that already exists. */
export async function createIssueComment(
	issueId: number,
	content: string,
	clientCommentId: string
): Promise<IssueComment> {
	const body = { client_comment_id: clientCommentId, content };
	return (await send(`/issues/${issueId}/comments`, 'POST', body)).json();
}

export async function updateIssueComment(
	commentId: number,
	content: string
): Promise<IssueComment> {
	return (await send(`/me/issue-comments/${commentId}`, 'PUT', { content })).json();
}

export async function deleteIssueComment(commentId: number): Promise<void> {
	await send(`/me/issue-comments/${commentId}`, 'DELETE');
}

/** Admins only: remove the comment of another member. */
export async function moderateIssueComment(commentId: number): Promise<void> {
	await send(`/admin/issue-comments/${commentId}`, 'DELETE');
}
