import type {
	PasskeyAuthenticationCredential,
	PasskeyRegistrationCredential
} from '#lib/api/passkeys.js';
import { browserError, PasskeyError } from './errors.js';

export function passkeysSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		window.isSecureContext === true &&
		typeof window.PublicKeyCredential === 'function' &&
		typeof navigator.credentials?.create === 'function' &&
		typeof navigator.credentials.get === 'function'
	);
}

/** Whether the browser can offer passkeys inside the autofill list of the email field. */
export async function passkeyAutofillSupported(): Promise<boolean> {
	if (!passkeysSupported()) return false;
	try {
		return (await window.PublicKeyCredential.isConditionalMediationAvailable?.()) === true;
	} catch {
		return false;
	}
}

export function encodeBase64Url(data: ArrayBuffer): string {
	let binary = '';
	for (const byte of new Uint8Array(data)) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function decodeBase64Url(value: string): ArrayBuffer {
	const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
	return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer;
}

function descriptors(
	list: PublicKeyCredentialDescriptorJSON[] | undefined
): PublicKeyCredentialDescriptor[] {
	return (list ?? []).map(({ id, transports }) => ({
		type: 'public-key',
		id: decodeBase64Url(id),
		transports: transports as AuthenticatorTransport[] | undefined
	}));
}

export async function createCredential(
	options: PublicKeyCredentialCreationOptionsJSON
): Promise<PasskeyRegistrationCredential> {
	const publicKey = {
		...options,
		challenge: decodeBase64Url(options.challenge),
		user: { ...options.user, id: decodeBase64Url(options.user.id) },
		excludeCredentials: descriptors(options.excludeCredentials)
	} as PublicKeyCredentialCreationOptions;
	const credential = await ask(() => navigator.credentials.create({ publicKey }));
	const response = credential.response as AuthenticatorAttestationResponse;
	const discoverable = credential.getClientExtensionResults().credProps?.rk;
	return {
		rawId: encodeBase64Url(credential.rawId),
		type: credential.type,
		response: {
			attestationObject: encodeBase64Url(response.attestationObject),
			clientDataJSON: encodeBase64Url(response.clientDataJSON),
			transports: response.getTransports?.() ?? []
		},
		clientExtensionResults:
			typeof discoverable === 'boolean' ? { credProps: { rk: discoverable } } : {}
	};
}

export async function getCredential(
	options: PublicKeyCredentialRequestOptionsJSON,
	{ autofill = false, signal }: { autofill?: boolean; signal?: AbortSignal } = {}
): Promise<PasskeyAuthenticationCredential> {
	const publicKey = {
		...options,
		challenge: decodeBase64Url(options.challenge),
		allowCredentials: descriptors(options.allowCredentials)
	} as PublicKeyCredentialRequestOptions;
	const credential = await ask(() =>
		navigator.credentials.get({
			publicKey,
			signal,
			...(autofill ? { mediation: 'conditional' as const } : {})
		})
	);
	const response = credential.response as AuthenticatorAssertionResponse;
	return {
		rawId: encodeBase64Url(credential.rawId),
		type: credential.type,
		response: {
			authenticatorData: encodeBase64Url(response.authenticatorData),
			clientDataJSON: encodeBase64Url(response.clientDataJSON),
			signature: encodeBase64Url(response.signature),
			userHandle: response.userHandle ? encodeBase64Url(response.userHandle) : null
		}
	};
}

async function ask(request: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
	if (!passkeysSupported())
		throw new PasskeyError('Dieser Browser unterstützt keine Passkeys.', 'UNSUPPORTED');
	let credential: Credential | null;
	try {
		credential = await request();
	} catch (cause) {
		throw browserError(cause);
	}
	if (!credential) throw browserError(null);
	return credential as PublicKeyCredential;
}
