import { apiFetch } from '#lib/api/session.js';
import type { LoginResponse } from '#lib/api/auth.js';
import { TwoFactorError } from '#lib/two-factor/errors.js';

export interface TwoFactorStatus {
	enabled: boolean;
	enabled_at: string | null;
	recovery_codes_left: number;
	/** The second factor protects the password, so accounts without one cannot use it. */
	password_sign_in: boolean;
}

export interface TwoFactorSetup {
	secret: string;
	otpauth_uri: string;
	qr_code: { size: number; path: string };
	expires_in_seconds: number;
}

export interface RecoveryCodes {
	recovery_codes: string[];
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
	let response: Response;
	try {
		response = await apiFetch(`/api/v1${path}`, {
			method,
			credentials: 'same-origin',
			cache: 'no-store',
			...(body === undefined
				? {}
				: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
		});
	} catch {
		throw TwoFactorError.offline();
	}
	if (!response.ok) throw await TwoFactorError.fromResponse(response);
	return (response.status === 204 ? undefined : await response.json()) as T;
}

/** Second step of the sign-in. The browser proves with a cookie that the password was correct. */
export const finishTwoFactorLogin = (code: string) =>
	request<LoginResponse>('POST', '/auth/login/two-factor', { code });

export const fetchTwoFactorStatus = () => request<TwoFactorStatus>('GET', '/me/two-factor');

export const startTwoFactorSetup = (currentCode?: string) =>
	request<TwoFactorSetup>(
		'POST',
		'/me/two-factor/setup',
		currentCode ? { current_code: currentCode } : {}
	);

export const confirmTwoFactorSetup = (code: string) =>
	request<RecoveryCodes>('POST', '/me/two-factor/confirm', { code });

export const renewRecoveryCodes = (code: string) =>
	request<RecoveryCodes>('POST', '/me/two-factor/recovery-codes', { code });

export const disableTwoFactor = (code: string) =>
	request<void>('POST', '/me/two-factor/disable', { code });
