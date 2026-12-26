import { vi } from 'vitest';

export const bytes = (...values: number[]) => Uint8Array.from(values).buffer;

export const creationOptions = {
	rp: { id: 'localhost', name: 'LILLY' },
	user: { id: 'BwcH', name: 'sammler@example.test', displayName: 'Sammler' },
	challenge: '-_8',
	pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
	excludeCredentials: [{ type: 'public-key', id: 'AQID', transports: ['internal'] }],
	extensions: { credProps: true }
} as unknown as PublicKeyCredentialCreationOptionsJSON;

export const requestOptions = {
	rpId: 'localhost',
	challenge: 'AAEC',
	userVerification: 'required'
} as PublicKeyCredentialRequestOptionsJSON;

/** What a browser returns, including methods and fields the server must never receive. */
export function createdCredential(overrides: { rk?: unknown; transports?: string[] | null } = {}) {
	const { rk = true, transports = ['internal', 'hybrid'] } = overrides;
	return {
		id: 'AQID',
		rawId: bytes(1, 2, 3),
		type: 'public-key',
		authenticatorAttachment: 'platform',
		getClientExtensionResults: () => ({
			...(rk === undefined ? {} : { credProps: { rk } }),
			prf: { enabled: true }
		}),
		response: {
			attestationObject: bytes(4, 5),
			clientDataJSON: bytes(6),
			getTransports: transports === null ? undefined : () => transports,
			getPublicKey: () => bytes(9)
		}
	};
}

export function receivedCredential(userHandle: ArrayBuffer | null = bytes(7, 7, 7)) {
	return {
		id: 'AQID',
		rawId: bytes(1, 2, 3),
		type: 'public-key',
		getClientExtensionResults: () => ({}),
		response: {
			authenticatorData: bytes(255, 254),
			clientDataJSON: bytes(6),
			signature: bytes(8),
			userHandle
		}
	};
}

export const registrationJson = {
	rawId: 'AQID',
	type: 'public-key',
	response: { attestationObject: 'BAU', clientDataJSON: 'Bg', transports: ['internal', 'hybrid'] },
	clientExtensionResults: { credProps: { rk: true } }
};

export const authenticationJson = {
	rawId: 'AQID',
	type: 'public-key',
	response: {
		authenticatorData: '__4',
		clientDataJSON: 'Bg',
		signature: 'CA',
		userHandle: 'BwcH'
	}
};

/** Give jsdom the WebAuthn interface of a current browser. */
export function installPasskeySupport({ autofill = false }: { autofill?: boolean } = {}) {
	const create = vi.fn();
	const get = vi.fn();
	const isConditionalMediationAvailable = vi.fn().mockResolvedValue(autofill);
	vi.stubGlobal('isSecureContext', true);
	vi.stubGlobal(
		'PublicKeyCredential',
		Object.assign(function PublicKeyCredential() {}, { isConditionalMediationAvailable })
	);
	Object.defineProperty(navigator, 'credentials', {
		configurable: true,
		value: { create, get }
	});
	return { create, get, isConditionalMediationAvailable };
}

export function removePasskeySupport() {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, 'credentials');
}
