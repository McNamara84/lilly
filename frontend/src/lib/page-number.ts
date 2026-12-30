/** Page of a list that the address names. Unknown or invalid values stand for the first one. */
export function parsePageNumber(params: Pick<URLSearchParams, 'get'>): number {
	const page = Number(params.get('page'));
	return Number.isSafeInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1;
}
