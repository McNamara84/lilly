export function isPrivateCachePath(pathname: string): boolean {
	return (
		pathname.startsWith('/api/') ||
		(pathname.startsWith('/media/') && !pathname.startsWith('/media/covers/'))
	);
}

/** Pages that open directly without a connection. */
export const OFFLINE_PAGES = ['/', '/login', '/collection', '/collection/add'] as const;

/** The offline page that belongs to an address, or null if the address needs a connection. */
export function offlinePage(pathname: string): (typeof OFFLINE_PAGES)[number] | null {
	return OFFLINE_PAGES.find((page) => pathname === page || pathname === `${page}/`) ?? null;
}
