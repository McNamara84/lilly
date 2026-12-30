import { isCurrentOfflineSession, offlineSessionVersion } from '#lib/offline/session.js';

const API_BASE = '/api/v1';
/** Sent by the server before it does anything, so the request can be repeated without side effects. */
const SESSION_REQUIRED = 'SESSION_REQUIRED';
const RENEWAL_TIMEOUT_MS = 30_000;

let renewal: Promise<boolean> | null = null;
let renewals = 0;
let check: Promise<void> | null = null;
let endSession: () => void = () => undefined;

/** Called when the server refuses to renew the session, so that only a new sign-in helps. */
export function onSessionEnded(listener: () => void): void {
	endSession = listener;
}

/**
 * Run one task that changes the session cookies at a time, across all tabs. A renewal replaces the
 * token that the next one needs, and one that ends after the sign-out would sign in again.
 */
export async function changeSession<T>(task: () => Promise<T>): Promise<T> {
	// Missing without HTTPS, for example on a phone in the local network during development.
	return navigator.locks ? navigator.locks.request('lilly-session', task) : task();
}

/**
 * Read an answer that nobody needs. The server forbids to store answers, and Chromium then keeps
 * the request open until its answer is read.
 */
export function discardAnswer(response: Response): void {
	void response.text().catch(() => undefined);
}

async function renew(): Promise<boolean> {
	const version = offlineSessionVersion();
	const response = await changeSession(() =>
		fetch(`${API_BASE}/auth/refresh`, {
			method: 'POST',
			credentials: 'same-origin',
			signal: AbortSignal.timeout(RENEWAL_TIMEOUT_MS)
		})
	);
	discardAnswer(response);
	if (response.ok) renewals++;
	else if ([401, 403].includes(response.status) && isCurrentOfflineSession(version)) endSession();
	return response.ok;
}

/** `active:<user>` or `blocked:<user>` after a sign-out; other parts change with every sign-in. */
function currentAccount(): string {
	return offlineSessionVersion().split(':', 2).join(':');
}

export function isSessionRequired(status: number, body: unknown): boolean {
	return status === 401 && (body as { code?: unknown } | null)?.code === SESSION_REQUIRED;
}

/**
 * The session cookie only lives for minutes. Renew it when the server misses it, then repeat the
 * request. A failed connection during the renewal is thrown like one during the request itself.
 */
export async function withSession<T>(
	send: () => Promise<T>,
	isRejected: (result: T) => boolean | Promise<boolean>
): Promise<T> {
	const account = currentAccount();
	const known = renewals;
	const result = await send();
	if (!(await isRejected(result)) || account.startsWith('blocked:')) return result;
	if (renewals === known) {
		renewal ??= renew().finally(() => (renewal = null));
		if (!(await renewal)) return result;
	}
	return currentAccount() === account ? send() : result;
}

/** `fetch` for the API of LILLY. */
export function apiFetch(...request: Parameters<typeof fetch>): Promise<Response> {
	return withSession(
		() => fetch(...request),
		async (response) =>
			response.status === 401 &&
			isSessionRequired(
				response.status,
				await response
					.clone()
					.json()
					.catch(() => null)
			)
	);
}

/**
 * Some public answers contain something personal, such as the own rating. The server gives them to
 * everybody, so nothing would show that the session has expired.
 */
export function ensureSession(): Promise<void> {
	check ??= apiFetch(`${API_BASE}/auth/me`, { credentials: 'same-origin' })
		.then(discardAnswer, () => undefined)
		.finally(() => (check = null));
	return check;
}
