import { apiFetch } from '#lib/api/session.js';
import type { RatingSummary } from '#lib/api/trades.js';

const API_BASE = '/api/v1';

export type CollectorSort = 'collection_size' | 'display_name';

/** A member whose profile and collection are both public. */
export interface Collector {
	id: number;
	display_name: string;
	avatar_url: string | null;
	location: string | null;
	issue_count: number;
	rating_summary: RatingSummary;
}

export interface PaginatedCollectors {
	data: Collector[];
	page: number;
	per_page: number;
	total: number;
}

export interface CollectorQuery {
	q: string;
	sort: CollectorSort;
	page: number;
}

export interface CommunityStatistics {
	/** UTC without a time zone suffix. */
	generated_at: string;
	rules: {
		refresh_minutes: number;
		trade_window_days: number;
		minimum_members: number;
		ranking_limit: number;
	};
	totals: { collectors: number; copies: number; completed_trades: number };
	popular_series: {
		rank: number;
		series_name: string;
		series_slug: string;
		collector_count: number;
	}[];
	wanted_issues: {
		rank: number;
		issue_id: number;
		issue_number: number;
		title: string;
		series_name: string;
		series_slug: string;
		cover_local_path: string | null;
		/** Edition or earlier publication of a cover that replaces the missing cover of this issue. */
		cover_edition?: string | null;
		member_count: number;
	}[];
	active_traders: {
		rank: number;
		trade_count: number;
		/** Null unless the profile is public. */
		member: { id: number; display_name: string; avatar_url: string | null } | null;
	}[];
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(typeof body?.error === 'string' ? body.error : 'Ein Fehler ist aufgetreten.');
	}
	return response.json();
}

export async function fetchCollectors(
	{ q, sort, page }: CollectorQuery,
	perPage: number
): Promise<PaginatedCollectors> {
	const query = new URLSearchParams({ sort, page: String(page), per_page: String(perPage) });
	if (q) query.set('q', q);
	return handleResponse(await apiFetch(`${API_BASE}/users?${query}`));
}

export async function fetchCommunityStatistics(): Promise<CommunityStatistics> {
	return handleResponse(await apiFetch(`${API_BASE}/community/statistics`));
}
