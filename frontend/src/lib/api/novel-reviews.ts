import { apiFetch, ensureSession } from '#lib/api/session.js';

const API_BASE = '/api/v1';

/** Star ratings of one novel by active members. Every edition shows the same. */
export interface NovelRating {
	novel_id: number;
	count: number;
	/** One decimal place; null while there is no rating. */
	average: number | null;
	/** Null without an own rating and for visitors. */
	my_score: number | null;
}

export interface NovelComment {
	id: number;
	novel_id: number;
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

export interface PaginatedNovelComments {
	data: NovelComment[];
	page: number;
	per_page: number;
	total: number;
}

async function send(path: string, method = 'GET', body?: unknown): Promise<Response> {
	const response = await apiFetch(`${API_BASE}${path}`, {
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

/** Members need a valid session, because the answer contains their own rating. */
export async function fetchNovelRating(novelId: number, member: boolean): Promise<NovelRating> {
	if (member) await ensureSession();
	return (await send(`/novels/${novelId}/rating`)).json();
}

export async function rateNovel(novelId: number, score: number): Promise<NovelRating> {
	return (await send(`/me/novel-ratings/${novelId}`, 'PUT', { score })).json();
}

export async function withdrawNovelRating(novelId: number): Promise<NovelRating> {
	return (await send(`/me/novel-ratings/${novelId}`, 'DELETE')).json();
}

/** Members need a valid session, because the answer names the comments that they can change. */
export async function fetchNovelComments(
	novelId: number,
	page: number,
	perPage: number,
	member: boolean
): Promise<PaginatedNovelComments> {
	if (member) await ensureSession();
	const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
	return (await send(`/novels/${novelId}/comments?${query}`)).json();
}

/** Repeating a request with the same key returns the comment that already exists. */
export async function createNovelComment(
	novelId: number,
	content: string,
	clientCommentId: string
): Promise<NovelComment> {
	const body = { client_comment_id: clientCommentId, content };
	return (await send(`/novels/${novelId}/comments`, 'POST', body)).json();
}

export async function updateNovelComment(
	commentId: number,
	content: string
): Promise<NovelComment> {
	return (await send(`/me/novel-comments/${commentId}`, 'PUT', { content })).json();
}

export async function deleteNovelComment(commentId: number): Promise<void> {
	await send(`/me/novel-comments/${commentId}`, 'DELETE');
}

/** Admins only: remove the comment of another member. */
export async function moderateNovelComment(commentId: number): Promise<void> {
	await send(`/admin/novel-comments/${commentId}`, 'DELETE');
}
