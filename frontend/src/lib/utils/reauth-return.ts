/**
 * Google and GitHub always return to the profile after a repeated sign-in. The page that asked for
 * it is remembered here. Only known pages are accepted, so the value can never lead elsewhere.
 */
const STORAGE_KEY = 'lilly-reauth-return';
const PAGES = ['account/data-export', 'account/security'] as const;

export type ReauthReturnPage = (typeof PAGES)[number];

export function rememberReauthReturn(page: ReauthReturnPage): void {
	sessionStorage.setItem(STORAGE_KEY, page);
}

/** Read the remembered page once. */
export function takeReauthReturn(): ReauthReturnPage | null {
	const page = sessionStorage.getItem(STORAGE_KEY);
	sessionStorage.removeItem(STORAGE_KEY);
	return PAGES.find((known) => known === page) ?? null;
}
