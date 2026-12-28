import { apiFetch, isSessionRequired, withSession } from '#lib/api/session.js';

const API_BASE = '/api/v1';

export interface CollectionPhoto {
	id: number;
	content_url: string;
	sort_order: number;
	media_type: string;
	byte_size: number;
	width: number;
	height: number;
	created_at: string;
}

export interface PhotoPolicy {
	allowed_media_types: string[];
	max_upload_bytes: number;
	max_photos: number;
	max_edge: number;
}

export const DEFAULT_PHOTO_POLICY: PhotoPolicy = {
	allowed_media_types: ['image/jpeg', 'image/png', 'image/webp'],
	max_upload_bytes: 5 * 1024 * 1024,
	max_photos: 4,
	max_edge: 2048
};

async function errorMessage(response: Response): Promise<string> {
	const body = await response.json().catch(() => null);
	return typeof body?.error === 'string' && body.error
		? body.error
		: `Foto-Anfrage fehlgeschlagen (${response.status})`;
}

export async function fetchPhotoPolicy(signal?: AbortSignal): Promise<PhotoPolicy> {
	const response = await apiFetch(`${API_BASE}/media/photo-policy`, { signal });
	if (!response.ok) throw new Error(await errorMessage(response));
	return response.json();
}

export async function fetchCollectionPhotos(
	entryId: number,
	signal?: AbortSignal
): Promise<CollectionPhoto[]> {
	const response = await apiFetch(`${API_BASE}/me/collection/${entryId}/photos`, {
		credentials: 'same-origin',
		signal
	});
	if (!response.ok) throw new Error(await errorMessage(response));
	return response.json();
}

export async function uploadCollectionPhoto(
	entryId: number,
	file: File,
	onProgress: (percent: number) => void,
	signal?: AbortSignal
): Promise<CollectionPhoto> {
	const { status, response } = await withSession(
		() => sendPhoto(entryId, file, onProgress, signal),
		(request) => isSessionRequired(request.status, request.response)
	);
	if (status >= 200 && status < 300) {
		onProgress(100);
		return response as CollectionPhoto;
	}
	throw new Error(
		typeof response?.error === 'string' && response.error
			? response.error
			: `Foto-Upload fehlgeschlagen (${status})`
	);
}

/** Resolves with every answer of the server. `fetch` cannot report the progress of an upload. */
function sendPhoto(
	entryId: number,
	file: File,
	onProgress: (percent: number) => void,
	signal?: AbortSignal
): Promise<XMLHttpRequest> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException('Foto-Upload abgebrochen', 'AbortError'));
			return;
		}
		const request = new XMLHttpRequest();
		const abort = () => request.abort();
		request.open('POST', `${API_BASE}/me/collection/${entryId}/photos`);
		request.responseType = 'json';
		request.withCredentials = true;
		request.upload.addEventListener('progress', (event) => {
			if (event.lengthComputable && event.total > 0) {
				onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
			}
		});
		request.addEventListener('load', () => {
			signal?.removeEventListener('abort', abort);
			resolve(request);
		});
		request.addEventListener('error', () => {
			signal?.removeEventListener('abort', abort);
			reject(new Error('Die Verbindung beim Foto-Upload ist abgebrochen.'));
		});
		request.addEventListener('abort', () => {
			signal?.removeEventListener('abort', abort);
			reject(new DOMException('Foto-Upload abgebrochen', 'AbortError'));
		});
		signal?.addEventListener('abort', abort, { once: true });
		const form = new FormData();
		form.append('photo', file, file.name);
		request.send(form);
	});
}

export async function deleteCollectionPhoto(
	entryId: number,
	photoId: number,
	signal?: AbortSignal
): Promise<void> {
	const response = await apiFetch(`${API_BASE}/me/collection/${entryId}/photos/${photoId}`, {
		method: 'DELETE',
		credentials: 'same-origin',
		signal
	});
	if (!response.ok) throw new Error(await errorMessage(response));
}
