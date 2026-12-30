import { apiFetch } from '#lib/api/session.js';
import { ApiError, apiErrorFrom, apiErrorFromBody, UserError } from '#lib/errors/index.js';
import type { ConditionGrade } from '#lib/collection/conditions.js';
import {
	deleteStoredCollectionEntry,
	getCachedProfile,
	mergeOnlineCollectionEntries,
	listConflicts,
	listStoredCollectionEntries,
	mergeCollectionEntries,
	replaceOfflineSnapshot
} from '#lib/offline/database.js';
import {
	IncompleteCatalogueError,
	answeredChanges,
	confirmedEntryId,
	queueCollectionCreate,
	queueCollectionUpdate,
	readLocalCollection,
	synchronizeCollection
} from '#lib/offline/collection.js';
import { isNetworkFailure } from '#lib/offline/network.js';
import type { EditionSummary, Novel } from '#lib/api/series.js';
import { offlineSessionVersion, isCurrentOfflineSession } from '#lib/offline/session.js';
import type { CollectionSyncResponse, OfflineSnapshot } from '#lib/offline/types.js';

const API_BASE = '/api/v1';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CollectionEntry {
	id: number;
	issue_id: number;
	/** Absent in entries stored offline by an earlier version. */
	edition?: EditionSummary | null;
	/** False if the edition of a copy is unknown or a wish accepts any edition. */
	edition_specified?: boolean;
	issue_number: number;
	issue_number_end?: number | null;
	title: string;
	/** In printed order. Absent in entries stored offline by an earlier version. */
	novels?: Novel[];
	series_id: number;
	series_name: string;
	series_slug: string;
	cover_url: string | null;
	cover_local_path: string | null;
	/** Edition or earlier publication of a cover that replaces the missing cover of this issue. */
	cover_edition?: string | null;
	copy_number: number | null;
	condition_grade: ConditionGrade | null;
	status: CollectionStatus;
	notes: string | null;
	revision?: number | null;
	created_at: string | null;
	updated_at: string | null;
	sync_state?: 'pending' | 'synced' | 'conflict';
}

export interface PaginatedCollection {
	data: CollectionEntry[];
	page: number;
	per_page: number;
	total: number;
}

export interface CollectionStats {
	total_issues: number | null;
	total_physical_owned: number;
	total_owned: number;
	total_duplicate: number;
	total_wanted: number;
	overall_progress_percent: number | null;
	series_stats: SeriesStats[];
}

export interface SeriesStats {
	series_id: number;
	series_name: string;
	series_slug: string;
	total_in_series: number | null;
	owned_count: number;
	duplicate_count: number;
	wanted_count: number;
	progress_percent: number | null;
	/** Editions of which the user owns a copy; empty for a series with a single edition. */
	editions?: EditionStats[];
	/** Copies of unknown edition. They count towards the series, but not towards an edition. */
	unknown_edition_copies?: number;
}

export interface EditionStats {
	key: string;
	name: string;
	is_main: boolean;
	total_in_edition: number;
	owned_count: number;
	progress_percent: number | null;
}

export interface AddCollectionEntryRequest {
	issue_id: number;
	condition_grade?: ConditionGrade;
	status?: PersistedCollectionStatus;
	notes?: string;
	copy_number?: number;
	/** Defaults to true, and to false for a wish. */
	edition_specified?: boolean;
}

/** What the issue editor saves. A new entry names its issue. */
export interface CollectionEntryForm extends UpdateCollectionEntryRequest {
	status: PersistedCollectionStatus;
	notes: string;
}

export interface UpdateCollectionEntryRequest {
	condition_grade?: ConditionGrade;
	status?: PersistedCollectionStatus;
	notes?: string;
	/** Moves the entry to the issue of another edition with one of its novels. */
	issue_id?: number;
	edition_specified?: boolean;
	base_revision?: number;
}

export type PersistedCollectionStatus = 'owned' | 'duplicate' | 'wanted';
export type CollectionStatus = PersistedCollectionStatus | 'missing';

export interface CollectionQueryParams {
	series_slug?: string;
	issue_id?: number;
	/** Together with `issue_id`: entries for its novels in all editions. */
	any_edition?: boolean;
	/** Key of an edition of the series: only entries, or missing issues, of this edition. */
	edition?: string;
	status?: string;
	issue_number?: number;
	condition?: string;
	title?: string;
	author?: string;
	condition_min?: string;
	condition_max?: string;
	sort?: string;
	sort_dir?: string;
	q?: string;
	page?: number;
	per_page?: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) throw await apiErrorFrom(response);
	return response.json();
}

function buildQueryString(params: CollectionQueryParams): string {
	const entries = Object.entries(params).filter(
		([, v]) => v !== undefined && v !== null && v !== ''
	);
	if (entries.length === 0) return '';
	const searchParams = new URLSearchParams();
	for (const [key, value] of entries) {
		searchParams.set(key, String(value));
	}
	return `?${searchParams.toString()}`;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

function currentSessionResult<T>(version: string, result: T): T {
	if (!isCurrentOfflineSession(version))
		throw new UserError('Die Sitzung wurde inzwischen beendet.');
	return result;
}

export async function fetchCollection(
	params: CollectionQueryParams = {},
	signal?: AbortSignal
): Promise<PaginatedCollection> {
	const version = offlineSessionVersion();
	const qs = buildQueryString(params);
	const init: RequestInit = { credentials: 'same-origin' };
	if (signal) init.signal = signal;
	try {
		const response = await apiFetch(`${API_BASE}/me/collection${qs}`, init);
		const result = await handleResponse<PaginatedCollection>(response);
		signal?.throwIfAborted();
		if (!isCurrentOfflineSession(version))
			throw new UserError('Die Sitzung wurde inzwischen beendet.');
		const confirmed = /^active:([1-9]\d*):/.exec(version);
		const userId = confirmed ? Number(confirmed[1]) : 0;
		if (userId > 0 && Number.isSafeInteger(userId)) {
			// The decision and page merge share one transaction with local edits.
			// Only queue counts and this page are read for a clean online session.
			const hasLocalChanges = await mergeOnlineCollectionEntries(
				userId,
				result.data.filter((entry) => entry.id > 0)
			).catch(() => null);
			signal?.throwIfAborted();
			if (!isCurrentOfflineSession(version))
				throw new UserError('Die Sitzung wurde inzwischen beendet.');
			if (hasLocalChanges !== null) {
				return currentSessionResult(
					version,
					hasLocalChanges ? await readLocalCollection(userId, params) : result
				);
			}
		}
		const profile = await getCachedProfile().catch(() => null);
		signal?.throwIfAborted();
		if (!isCurrentOfflineSession(version))
			throw new UserError('Die Sitzung wurde inzwischen beendet.');
		if (profile) {
			await mergeCollectionEntries(
				profile.id,
				result.data.filter((entry) => entry.id > 0)
			).catch(() => undefined);
			const local = await listStoredCollectionEntries(profile.id).catch(() => []);
			if (local.some((entry) => entry.sync_state === 'pending' || entry.sync_state === 'conflict'))
				return currentSessionResult(version, await readLocalCollection(profile.id, params));
		}
		return currentSessionResult(version, result);
	} catch (error) {
		signal?.throwIfAborted();
		if (!isCurrentOfflineSession(version))
			throw new UserError('Die Sitzung wurde inzwischen beendet.', { cause: error });
		if (!isNetworkFailure(error)) throw error;
		const profile = await getCachedProfile().catch(() => null);
		if (!profile) throw error;
		return currentSessionResult(version, await readLocalCollection(profile.id, params));
	}
}

async function fetchAllCollectionPages(
	params: Omit<CollectionQueryParams, 'page' | 'per_page'>,
	signal?: AbortSignal
): Promise<CollectionEntry[]> {
	const allEntries: CollectionEntry[] = [];
	let page = 1;
	let total = Infinity;

	while (allEntries.length < total) {
		const result = await fetchCollection({ ...params, page, per_page: 100 }, signal);
		allEntries.push(...result.data);
		total = result.total;
		if (result.data.length === 0) break;
		page++;
	}

	return allEntries;
}

export async function fetchAllCollectionEntries(
	seriesSlug: string,
	signal?: AbortSignal
): Promise<CollectionEntry[]> {
	return fetchAllCollectionPages({ series_slug: seriesSlug }, signal);
}

function assertCollectionWriteSession(version: string): void {
	if (version.startsWith('blocked:') || !isCurrentOfflineSession(version))
		throw new UserError('Die Sitzung wurde inzwischen beendet.');
}

async function addToCollectionOnline(body: AddCollectionEntryRequest): Promise<CollectionEntry> {
	const response = await apiFetch(`${API_BASE}/me/collection`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify(body)
	});
	return handleResponse<CollectionEntry>(response);
}

/** Saves a change that the queue refused because an issue is newer than the stored catalogue. */
async function saveOnlineInstead(
	refusal: unknown,
	version: string,
	userId: number,
	save: () => Promise<CollectionEntry>
): Promise<CollectionEntry> {
	if (!(refusal instanceof IncompleteCatalogueError)) throw refusal;
	assertCollectionWriteSession(version);
	try {
		const online = currentSessionResult(version, await save());
		void mergeCollectionEntries(userId, [online]).catch(() => undefined);
		return online;
	} catch (error) {
		throw isNetworkFailure(error) ? refusal : error;
	}
}

/** Sync results have a code only, and an old one may lack even that. */
const STATUS_OF_REJECTION: Record<string, number> = { not_found: 404, forbidden: 403 };

function refusalError({ status, code }: { status: string; code: string | null }): ApiError {
	return apiErrorFromBody(status === 'conflict' ? 409 : (STATUS_OF_REJECTION[code ?? ''] ?? 400), {
		code
	});
}

/** The queue keeps the change in these cases and sends it again without being asked. */
function willBeRepeated(error: unknown): boolean {
	return (
		isNetworkFailure(error) ||
		(error instanceof ApiError && (error.status >= 500 || error.status === 429))
	);
}

/** Returns the server's result, or the stored entry if the change has to wait. */
async function sendQueuedChange(
	version: string,
	userId: number,
	entry: CollectionEntry,
	mutationId: string
): Promise<CollectionEntry> {
	assertCollectionWriteSession(version);
	answeredChanges.add(mutationId);
	let confirmed: CollectionEntry | null | undefined;
	try {
		let response: CollectionSyncResponse | null;
		try {
			response = await synchronizeCollection(userId, sendCollectionSync);
		} catch (error) {
			if (willBeRepeated(error)) return currentSessionResult(version, entry);
			throw error;
		}
		const result = response?.results.find((candidate) => candidate.mutation_id === mutationId);
		if (result?.status === 'rejected' || result?.status === 'conflict') throw refusalError(result);
		if (!result) {
			// If an earlier change of the entry was refused, this one was put aside with it.
			const refused = (await listConflicts(userId)).find(
				({ mutation }) =>
					(mutation.operation === 'create' ? mutation.temp_entry_id : mutation.entry_id) ===
					entry.id
			);
			if (refused) throw refusalError(refused);
		}
		confirmed = result?.entry;
		return currentSessionResult(version, confirmed ?? entry);
	} finally {
		if (!confirmed) answeredChanges.delete(mutationId);
	}
}

export async function addToCollection(body: AddCollectionEntryRequest): Promise<CollectionEntry> {
	const version = offlineSessionVersion();
	assertCollectionWriteSession(version);
	const profile = await getCachedProfile().catch(() => null);
	assertCollectionWriteSession(version);
	if (!profile) return currentSessionResult(version, await addToCollectionOnline(body));

	let queued;
	try {
		queued = await queueCollectionCreate(profile.id, body);
	} catch (error) {
		return saveOnlineInstead(error, version, profile.id, () => addToCollectionOnline(body));
	}
	return sendQueuedChange(version, profile.id, queued.entry, queued.mutation.mutation_id);
}

async function updateCollectionEntryOnline(
	id: number,
	body: UpdateCollectionEntryRequest
): Promise<CollectionEntry> {
	const response = await apiFetch(`${API_BASE}/me/collection/${id}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify(body)
	});
	return handleResponse<CollectionEntry>(response);
}

export async function updateCollectionEntry(
	knownId: number,
	body: UpdateCollectionEntryRequest
): Promise<CollectionEntry> {
	const id = confirmedEntryId(knownId);
	const version = offlineSessionVersion();
	assertCollectionWriteSession(version);
	const profile = await getCachedProfile().catch(() => null);
	assertCollectionWriteSession(version);
	if (!profile) return currentSessionResult(version, await updateCollectionEntryOnline(id, body));

	const entries = await listStoredCollectionEntries(profile.id).catch(() => []);
	assertCollectionWriteSession(version);
	const stored = entries.find((entry) => entry.id === id);
	if (!stored) {
		const online = await updateCollectionEntryOnline(id, body);
		if (!isCurrentOfflineSession(version))
			throw new UserError('Die Sitzung wurde inzwischen beendet.');
		void mergeCollectionEntries(profile.id, [online]).catch(() => undefined);
		return online;
	}

	let queued;
	try {
		queued = await queueCollectionUpdate(profile.id, id, body);
	} catch (error) {
		// Unsent changes of the same entry have to reach the server first.
		if (stored.sync_state === 'pending' || stored.sync_state === 'conflict') throw error;
		return saveOnlineInstead(error, version, profile.id, () =>
			updateCollectionEntryOnline(id, body)
		);
	}
	return sendQueuedChange(version, profile.id, queued.entry, queued.mutation.mutation_id);
}

export async function deleteCollectionEntry(id: number): Promise<void> {
	const response = await apiFetch(`${API_BASE}/me/collection/${id}`, {
		method: 'DELETE',
		credentials: 'same-origin'
	});
	if (!response.ok) throw await apiErrorFrom(response);
	// Lists come from the local store as long as another change is waiting.
	const profile = await getCachedProfile().catch(() => null);
	if (profile) await deleteStoredCollectionEntry(profile.id, id).catch(() => undefined);
}

export async function fetchCollectionStats(): Promise<CollectionStats> {
	const response = await apiFetch(`${API_BASE}/me/collection/stats`, {
		credentials: 'same-origin'
	});
	return handleResponse<CollectionStats>(response);
}

export async function fetchCollectionEntryByIssue(
	issueId: number
): Promise<CollectionEntry | null> {
	const response = await apiFetch(`${API_BASE}/me/collection/by-issue/${issueId}`, {
		credentials: 'same-origin'
	});
	return handleResponse<CollectionEntry | null>(response);
}

/** Entries for the novels of an issue, in whatever edition. */
export async function fetchCollectionEntriesByIssue(issueId: number): Promise<CollectionEntry[]> {
	return fetchAllCollectionPages({ issue_id: issueId, any_edition: true });
}

export async function fetchOfflineSnapshot(): Promise<OfflineSnapshot> {
	const response = await apiFetch(`${API_BASE}/me/collection/offline-snapshot`, {
		credentials: 'same-origin'
	});
	return handleResponse<OfflineSnapshot>(response);
}

export async function refreshOfflineSnapshot(): Promise<void> {
	const version = offlineSessionVersion();
	const snapshot = await fetchOfflineSnapshot();
	if (!isCurrentOfflineSession(version)) return;
	await replaceOfflineSnapshot(snapshot);
	if (!isCurrentOfflineSession(version)) return;
	window.dispatchEvent(new Event('lilly:offline-change'));
}

export async function sendCollectionSync(
	mutations: Record<string, unknown>[]
): Promise<CollectionSyncResponse> {
	const version = offlineSessionVersion();
	const response = await apiFetch(`${API_BASE}/me/collection/sync`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify({ mutations }),
		signal: AbortSignal.timeout(30_000)
	});
	const result = await handleResponse<CollectionSyncResponse>(response);
	if (!isCurrentOfflineSession(version))
		throw new UserError('Die Sitzung wurde inzwischen beendet.');
	return result;
}

export async function syncPendingCollectionChanges(): Promise<CollectionSyncResponse | null> {
	const profile = await getCachedProfile().catch(() => null);
	if (!profile) return null;
	return synchronizeCollection(profile.id, sendCollectionSync);
}
