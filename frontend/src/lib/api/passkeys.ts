import { apiFetch } from '#lib/api/session.js';
import type { LoginResponse } from '#lib/api/auth.js';
import { networkRequestError, PasskeyError } from '#lib/passkeys/errors.js';

export interface PasskeyCeremony<Options> {
	ceremony_id: string;
	expires_in_seconds: number;
	public_key: Options;
}

/** Exactly the fields the server verifies. It rejects responses with anything else in them. */
export interface PasskeyRegistrationCredential {
	rawId: string;
	type: string;
	response: { attestationObject: string; clientDataJSON: string; transports: string[] };
	clientExtensionResults: { credProps?: { rk?: boolean } };
}

export interface PasskeyAuthenticationCredential {
	rawId: string;
	type: string;
	response: {
		authenticatorData: string;
		clientDataJSON: string;
		signature: string;
		userHandle: string | null;
	};
}

export interface PasskeyRegistrationRequest {
	display_name: string;
	email: string;
	privacy_consent: boolean;
	privacy_policy_version: string;
}

export interface Passkey {
	id: number;
	name: string;
	created_at: string;
	last_used_at: string | null;
}

export interface PasskeyList {
	passkeys: Passkey[];
	other_sign_in_method: boolean;
	max_passkeys: number;
}

export interface PasswordRecoveryRequest {
	token: string;
	password: string;
	password_confirmation: string;
	remove_existing: boolean;
}

type CreationCeremony = PasskeyCeremony<PublicKeyCredentialCreationOptionsJSON>;
type RequestCeremony = PasskeyCeremony<PublicKeyCredentialRequestOptionsJSON>;

const API_BASE = '/api/v1';

async function request<T>(
	method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
	path: string,
	body?: unknown,
	signal?: AbortSignal
): Promise<T> {
	let response: Response;
	try {
		response = await apiFetch(`${API_BASE}${path}`, {
			method,
			credentials: 'same-origin',
			cache: 'no-store',
			signal,
			...(body === undefined
				? {}
				: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
		});
	} catch (cause) {
		throw networkRequestError(cause);
	}
	if (!response.ok) throw await PasskeyError.fromResponse(response);
	return (response.status === 204 ? undefined : await response.json()) as T;
}

export const startPasskeyRegistration = (data: PasskeyRegistrationRequest) =>
	request<CreationCeremony>('POST', '/auth/passkeys/register/start', data);

export const finishPasskeyRegistration = (
	ceremony_id: string,
	credential: PasskeyRegistrationCredential
) =>
	request<{ message: string }>('POST', '/auth/passkeys/register/finish', {
		ceremony_id,
		credential
	});

export const startPasskeyLogin = (signal?: AbortSignal) =>
	request<RequestCeremony>('POST', '/auth/passkeys/login/start', undefined, signal);

export const finishPasskeyLogin = (
	ceremony_id: string,
	credential: PasskeyAuthenticationCredential
) => request<LoginResponse>('POST', '/auth/passkeys/login/finish', { ceremony_id, credential });

export const startPasskeyReauthentication = () =>
	request<RequestCeremony>('POST', '/auth/reauth/passkey/start');

export const finishPasskeyReauthentication = (
	ceremony_id: string,
	credential: PasskeyAuthenticationCredential
) =>
	request<{ message: string }>('POST', '/auth/reauth/passkey/finish', { ceremony_id, credential });

export const startPasskeyRecovery = (token: string) =>
	request<CreationCeremony>('POST', '/auth/passkeys/recovery/start', { token });

export const finishPasskeyRecovery = (
	ceremony_id: string,
	credential: PasskeyRegistrationCredential,
	remove_existing: boolean
) =>
	request<{ message: string }>('POST', '/auth/passkeys/recovery/finish', {
		ceremony_id,
		credential,
		remove_existing
	});

export const recoverWithPassword = (data: PasswordRecoveryRequest) =>
	request<{ message: string }>('POST', '/auth/passkeys/recovery/password', data);

export const fetchPasskeys = () => request<PasskeyList>('GET', '/me/passkeys');

export const startPasskeyAddition = () => request<CreationCeremony>('POST', '/me/passkeys/start');

export const finishPasskeyAddition = (
	ceremony_id: string,
	credential: PasskeyRegistrationCredential,
	name?: string
) =>
	request<Passkey>('POST', '/me/passkeys/finish', {
		ceremony_id,
		credential,
		...(name ? { name } : {})
	});

export const renamePasskey = (id: number, name: string) =>
	request<Passkey>('PATCH', `/me/passkeys/${id}`, { name });

export const deletePasskey = (id: number) => request<void>('DELETE', `/me/passkeys/${id}`);

export const revokeOtherSessions = () =>
	request<{ message: string }>('POST', '/me/sessions/revoke-others');
