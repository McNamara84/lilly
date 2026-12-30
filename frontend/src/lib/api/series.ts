import { apiFetch } from '#lib/api/session.js';
import { hasIssueNumber } from '#lib/collection/editions.js';
import { apiErrorFrom, isNotFound } from '#lib/errors/index.js';
import {
	getCachedProfile,
	getStoredIssue,
	listStoredIssues,
	listStoredSeries
} from '#lib/offline/database.js';
import { isNetworkFailure } from '#lib/offline/network.js';

const API_BASE = '/api/v1';
/** Page size of the server without a request for another one. */
const DEFAULT_PAGE_SIZE = 50;

/** Logo on LILLY's own origin, prepared on a 640×256 canvas. */
export interface SeriesLogo {
	asset_path: string;
	/** Background on which the logo stays legible, independent of the application theme. */
	backdrop: 'dark' | 'light';
}

export interface Series {
	id: number;
	name: string;
	slug: string;
	publisher: string | null;
	genre: string | null;
	frequency: string | null;
	total_issues: number | null;
	/** `running`, `completed` or `cancelled`; see `seriesStatusLabel`. */
	status: string;
	active: boolean;
	source_key?: string | null;
	source_record_id?: string | null;
	source_url: string | null;
	/** Absent in catalogues stored offline by an earlier version. */
	logo?: SeriesLogo | null;
	/**
	 * Published editions, starting with the main edition. Absent in catalogues stored offline by an
	 * earlier version.
	 */
	active_editions?: SeriesEdition[];
}

export interface SeriesEdition {
	/** Stable identifier within the series, for example in addresses. */
	key: string;
	name: string;
	is_main: boolean;
	/** How collectors recognise the edition, for example a green border. */
	identification: string | null;
}

/** A story. All of its editions share reading status, ratings and comments. */
export interface Novel {
	id: number;
	title: string;
}

/** Every edition of a series numbers its issues on its own. */
export interface EditionSummary {
	id: number;
	/** Stable identifier within the series, for example in collection files. */
	key: string;
	name: string;
	is_main: boolean;
	/** The series has no other active edition, so the name distinguishes nothing. */
	is_only: boolean;
}

/** An issue with at least one common novel. */
export interface IssueEdition {
	issue_id: number;
	edition: EditionSummary;
	/** How collectors recognise the edition, for example a green border. */
	identification: string | null;
	issue_number: number;
	issue_number_end: number | null;
	novel_ids: number[];
}

export interface Issue {
	id: number;
	series_id: number;
	/** Always sent by the server. */
	edition?: EditionSummary;
	issue_number: number;
	/** Last number of an issue that carries several, such as a double issue. */
	issue_number_end?: number | null;
	title: string;
	/** In printed order. */
	novels?: Novel[];
	/** This issue and those of other editions with one of its novels. Empty without a choice. */
	editions?: IssueEdition[];
	authors: string[];
	published_at: string | null;
	part_number: number | null;
	part_total: number | null;
	cycle: string | null;
	cover_artists: string[];
	keywords: string[];
	notes: string[];
	cover_url: string | null;
	cover_local_path: string | null;
	/** Edition or earlier publication of a cover that replaces the missing cover of this issue. */
	cover_edition?: string | null;
	source_key?: string | null;
	source_record_id?: string | null;
	source_wiki_url: string | null;
	/** Issues before and after this one in its edition. Only sent with a single issue. */
	previous?: IssueNeighbour | null;
	next?: IssueNeighbour | null;
}

export interface IssueNeighbour {
	id: number;
	issue_number: number;
	issue_number_end: number | null;
}

export interface PaginatedIssues {
	data: Issue[];
	page: number;
	per_page: number;
	total: number;
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) throw await apiErrorFrom(response);
	return response.json();
}

export async function fetchSeries(): Promise<Series[]> {
	try {
		const response = await apiFetch(`${API_BASE}/series`, {
			credentials: 'same-origin'
		});
		return handleResponse<Series[]>(response);
	} catch (error) {
		if (!isNetworkFailure(error)) throw error;
		const profile = await getCachedProfile().catch(() => null);
		if (!profile) throw error;
		return listStoredSeries(profile.id);
	}
}

/** Issues from the offline catalogue, or null without one. */
async function storedSeriesIssues(slug: string, edition?: string): Promise<Issue[] | null> {
	const profile = await getCachedProfile().catch(() => null);
	if (!profile) return null;
	const series = (await listStoredSeries(profile.id)).find((item) => item.slug === slug);
	if (!series) return [];
	return (await listStoredIssues(profile.id, series.id)).filter((issue) =>
		edition === undefined ? issue.edition?.is_main !== false : issue.edition?.key === edition
	);
}

/** Issues of the edition with this key, by default those of the main edition. */
export async function fetchSeriesIssues(
	slug: string,
	page: number = 1,
	per_page?: number,
	edition?: string
): Promise<PaginatedIssues> {
	try {
		return await requestSeriesIssues(slug, page, per_page, edition);
	} catch (error) {
		if (!isNetworkFailure(error)) throw error;
		const issues = await storedSeriesIssues(slug, edition);
		if (!issues) throw error;
		const size = per_page ?? DEFAULT_PAGE_SIZE;
		return {
			data: issues
				.sort((left, right) => left.issue_number - right.issue_number)
				.slice((page - 1) * size, page * size),
			page,
			per_page: size,
			total: issues.length
		};
	}
}

async function requestSeriesIssues(
	slug: string,
	page: number,
	per_page?: number,
	edition?: string
): Promise<PaginatedIssues> {
	const params = new URLSearchParams({ page: String(page) });
	if (per_page !== undefined) params.set('per_page', String(per_page));
	return requestIssues(slug, params, edition);
}

async function requestIssues(
	slug: string,
	params: URLSearchParams,
	edition?: string
): Promise<PaginatedIssues> {
	if (edition !== undefined) params.set('edition', edition);
	const response = await apiFetch(
		`${API_BASE}/series/${encodeURIComponent(slug)}/issues?${params.toString()}`,
		{
			credentials: 'same-origin'
		}
	);
	return handleResponse<PaginatedIssues>(response);
}

/** Page of `fetchSeriesIssues` that contains this issue number, or null if there is none. */
export async function findIssuePage(
	slug: string,
	issue_number: number,
	edition?: string
): Promise<number | null> {
	try {
		const params = new URLSearchParams({ issue_number: String(issue_number) });
		return (await requestIssues(slug, params, edition)).page;
	} catch (error) {
		if (isNotFound(error)) return null;
		if (!isNetworkFailure(error)) throw error;
		const issues = await storedSeriesIssues(slug, edition);
		if (!issues) throw error;
		const index = issues
			.sort((left, right) => left.issue_number - right.issue_number)
			.findIndex((issue) => hasIssueNumber(issue, issue_number));
		return index < 0 ? null : Math.floor(index / DEFAULT_PAGE_SIZE) + 1;
	}
}

/** All issues of the edition with this key, by default those of the main edition. */
export async function fetchAllSeriesIssues(slug: string, edition?: string): Promise<Issue[]> {
	try {
		const allIssues: Issue[] = [];
		let page = 1;
		let total = Infinity;

		while (allIssues.length < total) {
			const result = await requestSeriesIssues(slug, page, 100, edition);
			allIssues.push(...result.data);
			total = result.total;
			if (result.data.length === 0) break;
			page++;
		}

		return allIssues;
	} catch (error) {
		if (!isNetworkFailure(error)) throw error;
		const issues = await storedSeriesIssues(slug, edition);
		if (!issues) throw error;
		return issues;
	}
}

export async function fetchIssue(id: number): Promise<Issue> {
	try {
		const response = await apiFetch(`${API_BASE}/issues/${id}`, {
			credentials: 'same-origin'
		});
		return handleResponse<Issue>(response);
	} catch (error) {
		if (!isNetworkFailure(error)) throw error;
		const profile = await getCachedProfile().catch(() => null);
		if (!profile) throw error;
		const issue = await getStoredIssue(profile.id, id);
		if (!issue) throw error;
		return issue;
	}
}
