import { apiFetch } from '#lib/api/session.js';

const API_BASE = '/api/v1';

export type ReadingStatus = 'read' | 'unread';

export interface SeriesReadingProgress {
	series_id: number;
	series_name: string;
	series_slug: string;
	read_count: number;
	published_count: number;
	/** Null while a series has no published novel. */
	progress_percent: number | null;
}

export interface NovelReadingStatus {
	novel_id: number;
	status: ReadingStatus;
	read_at: string | null;
	/** Every active series in which the novel appears. */
	series_progress: SeriesReadingProgress[];
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(typeof body?.error === 'string' ? body.error : 'Ein Fehler ist aufgetreten.');
	}
	return response.json();
}

/** Novels in active series that the signed-in user has read, optionally of one series. */
export async function fetchReadNovelIds(seriesSlug?: string): Promise<ReadonlySet<number>> {
	const query = seriesSlug ? `?${new URLSearchParams({ series_slug: seriesSlug })}` : '';
	const response = await apiFetch(`${API_BASE}/me/reading-status${query}`, {
		credentials: 'same-origin'
	});
	return new Set((await handleResponse<{ read_novel_ids: number[] }>(response)).read_novel_ids);
}

export async function fetchReadingStatus(novelId: number): Promise<NovelReadingStatus> {
	const response = await apiFetch(`${API_BASE}/me/reading-status/${novelId}`, {
		credentials: 'same-origin'
	});
	return handleResponse<NovelReadingStatus>(response);
}

export async function setReadingStatus(
	novelId: number,
	status: ReadingStatus
): Promise<NovelReadingStatus> {
	const response = await apiFetch(`${API_BASE}/me/reading-status/${novelId}`, {
		method: 'PUT',
		credentials: 'same-origin',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ status })
	});
	return handleResponse<NovelReadingStatus>(response);
}

/** Reading progress of every active series, including series without a read novel. */
export async function fetchReadingProgress(): Promise<SeriesReadingProgress[]> {
	const response = await apiFetch(`${API_BASE}/me/reading-progress`, {
		credentials: 'same-origin'
	});
	return (await handleResponse<{ series: SeriesReadingProgress[] }>(response)).series;
}
