import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { offlineSessionVersion } from '#lib/offline/session.js';

const STORAGE_KEY = 'lilly-sign-in-return';
/** Only resolves paths and never appears in a result. */
const ORIGIN = 'https://lilly.invalid';
/** The sign-in pages themselves and addresses that are no pages. */
const NOT_A_TARGET = /^\/(?:login|register|api|media)(?:\/|$)/;

/** A path within LILLY with its query, or null for anything else and for the sign-in pages. */
export function safeReturnPath(value: string | null): string | null {
	if (!value?.startsWith('/')) return null;
	let url: URL;
	try {
		url = new URL(value, ORIGIN);
	} catch {
		return null;
	}
	// `/.//evil.example` stays on the origin, but its path would lead to another host.
	if (url.origin !== ORIGIN || url.pathname.startsWith('//')) return null;
	return NOT_A_TARGET.test(url.pathname) ? null : url.pathname + url.search;
}

/** Address of the page, with `return_to` unless the target is missing or the start page. */
export function withReturnPath(page: 'login' | 'register', target: string | null): string {
	const path = safeReturnPath(target);
	return path === null || path === '/' || path.startsWith('/?')
		? resolve(page)
		: `${resolve(page)}?return_to=${encodeURIComponent(path)}`;
}

const versionAtStart = offlineSessionVersion();

/**
 * Whether the open page still belongs to a member who signed out, in this tab or in another one.
 * Opening an address after the sign-out is a new request, going back or reloading is not.
 */
function belongsToSignedOutMember(): boolean {
	const version = offlineSessionVersion();
	if (!version.startsWith('blocked:')) return false;
	const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
	return version !== versionAtStart || load?.type !== 'navigate';
}

/**
 * Leave a protected page for the sign-in, which leads back to the current address. After a sign-out
 * it does not, because the next person must not get the page of the previous one.
 */
export function requireSignIn(): void {
	// `page.url` would make the calling effect run again as soon as the sign-in opens.
	const { pathname, search } = window.location;
	if (pathname === resolve('login')) return;
	// Going back from the sign-in must not lead to the protected page and from there to the sign-in.
	// eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route
	void goto(withReturnPath('login', belongsToSignedOutMember() ? null : pathname + search), {
		replace: true
	});
}

/** Google and GitHub lose the query, so this tab remembers the target. `null` forgets an older one. */
export function rememberOAuthReturn(target: string | null): void {
	const path = safeReturnPath(target);
	// Linking an identity is only a step on the way to an older target.
	if (path === '/oauth/link') return;
	if (path === null) sessionStorage.removeItem(STORAGE_KEY);
	else sessionStorage.setItem(STORAGE_KEY, path);
}

/** Read the remembered target once. */
export function takeOAuthReturn(): string | null {
	const target = sessionStorage.getItem(STORAGE_KEY);
	sessionStorage.removeItem(STORAGE_KEY);
	return safeReturnPath(target);
}
