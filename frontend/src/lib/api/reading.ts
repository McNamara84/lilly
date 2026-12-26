const API_BASE = '/api/v1';

export type ReadingStatus = 'read' | 'unread';

export interface SeriesReadingProgress {
	series_id: number;
	series_name: string;
	series_slug: string;
	read_count: number;
	published_count: number;
	/** Null while a series has no published issue. */
	progress_percent: number | null;
}

export interface IssueReadingStatus {
	issue_id: number;
	status: ReadingStatus;
	read_at: string | null;
	series_progress: SeriesReadingProgress;
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(typeof body?.error === 'string' ? body.error : 'Ein Fehler ist aufgetreten.');
	}
	return response.json();
}

/** Issues of active series that the signed-in user has read, optionally of one series. */
export async function fetchReadIssueIds(seriesSlug?: string): Promise<ReadonlySet<number>> {
	const query = seriesSlug ? `?${new URLSearchParams({ series_slug: seriesSlug })}` : '';
	const response = await fetch(`${API_BASE}/me/reading-status${query}`, {
		credentials: 'same-origin'
	});
	return new Set((await handleResponse<{ read_issue_ids: number[] }>(response)).read_issue_ids);
}

export async function fetchReadingStatus(issueId: number): Promise<IssueReadingStatus> {
	const response = await fetch(`${API_BASE}/me/reading-status/${issueId}`, {
		credentials: 'same-origin'
	});
	return handleResponse<IssueReadingStatus>(response);
}

export async function setReadingStatus(
	issueId: number,
	status: ReadingStatus
): Promise<IssueReadingStatus> {
	const response = await fetch(`${API_BASE}/me/reading-status/${issueId}`, {
		method: 'PUT',
		credentials: 'same-origin',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ status })
	});
	return handleResponse<IssueReadingStatus>(response);
}

/** Reading progress of every active series, including series without a read issue. */
export async function fetchReadingProgress(): Promise<SeriesReadingProgress[]> {
	const response = await fetch(`${API_BASE}/me/reading-progress`, { credentials: 'same-origin' });
	return (await handleResponse<{ series: SeriesReadingProgress[] }>(response)).series;
}
