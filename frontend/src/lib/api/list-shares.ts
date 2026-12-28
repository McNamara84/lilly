import { apiFetch } from '#lib/api/session.js';
import type { EditionSummary } from '#lib/api/series.js';
import type { ConditionGrade } from '#lib/collection/conditions.js';

const API_BASE = '/api/v1';

export type SharedListType = 'wanted' | 'trade';

export interface ListShareSettings {
	enabled: boolean;
	show_edition: boolean;
	show_condition: boolean;
}

export interface ListShare extends ListShareSettings {
	/** Secret part of the public link; null while sharing is disabled. */
	token: string | null;
}

export type ListShares = Record<SharedListType, ListShare>;

export interface SharedListEntry {
	issue_id: number;
	issue_number: number;
	issue_number_end?: number | null;
	title: string;
	series_name: string;
	series_slug: string;
	cover_local_path: string | null;
	/** Edition or earlier publication of a cover that replaces the missing cover of this issue. */
	cover_edition?: string | null;
	/** Null if the owner does not publish editions. */
	edition: EditionSummary | null;
	edition_specified: boolean | null;
	condition_grade: ConditionGrade | null;
	/** Entries that look the same with the published details. */
	copies: number;
}

export interface SharedList {
	list_type: SharedListType;
	/** Null while the owner's profile is private. */
	owner: { id: number; display_name: string } | null;
	show_edition: boolean;
	show_condition: boolean;
	data: SharedListEntry[];
	page: number;
	per_page: number;
	total: number;
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(typeof body?.error === 'string' ? body.error : 'Ein Fehler ist aufgetreten.');
	}
	return response.json();
}

export async function fetchListShares(): Promise<ListShares> {
	const response = await apiFetch(`${API_BASE}/me/list-shares`, { credentials: 'same-origin' });
	return handleResponse<ListShares>(response);
}

export async function updateListShare(
	list: SharedListType,
	settings: ListShareSettings
): Promise<ListShare> {
	const response = await apiFetch(`${API_BASE}/me/list-shares/${list}`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify(settings)
	});
	return handleResponse<ListShare>(response);
}

/** Load one page of a shared list, or null when the link is unknown or no longer shared. */
export async function fetchSharedList(
	token: string,
	page: number,
	perPage: number
): Promise<SharedList | null> {
	const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
	const response = await apiFetch(
		`${API_BASE}/shared-lists/${encodeURIComponent(token)}?${query}`,
		{
			credentials: 'same-origin'
		}
	);
	if (response.status === 404) return null;
	return handleResponse<SharedList>(response);
}
