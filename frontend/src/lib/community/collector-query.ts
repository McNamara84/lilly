import type { CollectorQuery } from '#lib/api/community.js';

export const MAX_COLLECTOR_SEARCH_LENGTH = 100;

/** Read the list state from the address. Unknown or invalid values fall back to the default. */
export function parseCollectorQuery(params: Pick<URLSearchParams, 'get'>): CollectorQuery {
	const page = Number(params.get('page'));
	return {
		q: [...(params.get('q') ?? '').trim()].slice(0, MAX_COLLECTOR_SEARCH_LENGTH).join(''),
		sort: params.get('sort') === 'display_name' ? 'display_name' : 'collection_size',
		page: Number.isSafeInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1
	};
}

/** Defaults are left out, so that the plain address stays the start of the list. */
export function serializeCollectorQuery(query: CollectorQuery): string {
	const params = new URLSearchParams();
	if (query.q) params.set('q', query.q);
	if (query.sort !== 'collection_size') params.set('sort', query.sort);
	if (query.page > 1) params.set('page', String(query.page));
	return params.toString();
}
