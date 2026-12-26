import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createCredential,
	decodeBase64Url,
	encodeBase64Url,
	getCredential,
	passkeyAutofillSupported,
	passkeysSupported
} from '#lib/passkeys/browser.js';
import {
	browserError,
	networkRequestError,
	PasskeyCancelled,
	PasskeyError,
	passkeyErrorMessage
} from '#lib/passkeys/errors.js';
import {
	authenticationJson,
	bytes,
	createdCredential,
	creationOptions,
	installPasskeySupport,
	receivedCredential,
	registrationJson,
	removePasskeySupport,
	requestOptions
} from './fixtures/passkeys';

afterEach(removePasskeySupport);

const values = (buffer: unknown) => [...new Uint8Array(buffer as ArrayBuffer)];

describe('passkey support', () => {
	it('needs a secure context and the credentials interface', () => {
		expect(passkeysSupported()).toBe(false);
		installPasskeySupport();
		expect(passkeysSupported()).toBe(true);
		vi.stubGlobal('isSecureContext', false);
		expect(passkeysSupported()).toBe(false);
	});

	it('reports autofill only if the browser confirms it', async () => {
		expect(await passkeyAutofillSupported()).toBe(false);
		const { isConditionalMediationAvailable } = installPasskeySupport({ autofill: true });
		expect(await passkeyAutofillSupported()).toBe(true);
		isConditionalMediationAvailable.mockResolvedValue(false);
		expect(await passkeyAutofillSupported()).toBe(false);
		isConditionalMediationAvailable.mockRejectedValue(new Error('broken'));
		expect(await passkeyAutofillSupported()).toBe(false);
		vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
		expect(await passkeyAutofillSupported()).toBe(false);
	});
});

describe('base64url', () => {
	it.each([
		[[], ''],
		[[255, 254], '__4'],
		[[251, 255], '-_8'],
		[[0, 1, 2, 3], 'AAECAw']
	])('converts %j without padding', (data, text) => {
		expect(encodeBase64Url(bytes(...data))).toBe(text);
		expect(values(decodeBase64Url(text))).toEqual(data);
	});
});

describe('creating a passkey', () => {
	it('decodes the options and returns only the fields the server checks', async () => {
		const { create } = installPasskeySupport();
		create.mockResolvedValue(createdCredential());

		expect(await createCredential(creationOptions)).toEqual(registrationJson);

		const { publicKey } = create.mock.calls[0][0];
		expect(values(publicKey.challenge)).toEqual([251, 255]);
		expect(values(publicKey.user.id)).toEqual([7, 7, 7]);
		expect(publicKey.user.displayName).toBe('Sammler');
		expect(values(publicKey.excludeCredentials[0].id)).toEqual([1, 2, 3]);
		expect(publicKey.excludeCredentials[0].transports).toEqual(['internal']);
		expect(publicKey.extensions).toEqual({ credProps: true });
	});

	it('works with browsers that report neither transports nor credential properties', async () => {
		const { create } = installPasskeySupport();
		create.mockResolvedValue({
			...createdCredential({ transports: null }),
			getClientExtensionResults: () => ({})
		});
		const credential = await createCredential({
			...creationOptions,
			excludeCredentials: undefined
		});
		expect(credential.response.transports).toEqual([]);
		expect(credential.clientExtensionResults).toEqual({});
		expect(create.mock.calls[0][0].publicKey.excludeCredentials).toEqual([]);
	});

	it('passes on that a passkey is not discoverable', async () => {
		const { create } = installPasskeySupport();
		create.mockResolvedValue(createdCredential({ rk: false }));
		expect((await createCredential(creationOptions)).clientExtensionResults).toEqual({
			credProps: { rk: false }
		});
	});

	it('explains missing support instead of failing with a type error', async () => {
		await expect(createCredential(creationOptions)).rejects.toMatchObject({
			code: 'UNSUPPORTED',
			message: 'Dieser Browser unterstützt keine Passkeys.'
		});
	});

	it('treats an empty answer as a failure', async () => {
		const { create } = installPasskeySupport();
		create.mockResolvedValue(null);
		await expect(createCredential(creationOptions)).rejects.toBeInstanceOf(PasskeyError);
	});
});

describe('using a passkey', () => {
	it('asks with a dialog and returns the signed answer', async () => {
		const { get } = installPasskeySupport();
		get.mockResolvedValue(receivedCredential());
		expect(await getCredential(requestOptions)).toEqual(authenticationJson);
		const request = get.mock.calls[0][0];
		expect(request).not.toHaveProperty('mediation');
		expect(values(request.publicKey.challenge)).toEqual([0, 1, 2]);
		expect(request.publicKey.allowCredentials).toEqual([]);
		expect(request.publicKey.userVerification).toBe('required');
	});

	it('uses autofill mediation on request and keeps a missing user handle', async () => {
		const { get } = installPasskeySupport();
		get.mockResolvedValue(receivedCredential(null));
		const { signal } = new AbortController();
		const credential = await getCredential(requestOptions, { autofill: true, signal });
		expect(credential.response.userHandle).toBeNull();
		expect(get.mock.calls[0][0]).toMatchObject({ mediation: 'conditional', signal });
	});

	it('reports a closed dialog as cancelled', async () => {
		const { get } = installPasskeySupport();
		get.mockRejectedValue(new DOMException('', 'NotAllowedError'));
		await expect(getCredential(requestOptions)).rejects.toBeInstanceOf(PasskeyCancelled);
	});
});

describe('error messages', () => {
	it.each([
		['NotAllowedError', /abgebrochen/],
		['AbortError', /abgebrochen/],
		['InvalidStateError', /gibt es bereits einen Passkey/],
		['SecurityError', /unter dieser Adresse nicht/],
		['NotSupportedError', /keine passenden Passkeys/],
		['ConstraintError', /keine passenden Passkeys/],
		['UnknownError', /konnte den Passkey nicht verwenden/]
	])('explains the browser failure %s', (name, message) => {
		expect(passkeyErrorMessage(browserError(new DOMException('raw text', name)))).toMatch(message);
	});

	it('distinguishes aborted requests from connection problems', () => {
		expect(networkRequestError(new DOMException('', 'AbortError'))).toBeInstanceOf(
			PasskeyCancelled
		);
		expect(networkRequestError(new TypeError('Failed to fetch')).message).toMatch(
			/nicht erreichbar/
		);
	});

	it('never shows texts of unexpected failures', () => {
		expect(passkeyErrorMessage(new Error('secret internals'))).toBe(
			'Das hat nicht geklappt. Bitte versuche es später erneut.'
		);
		expect(passkeyErrorMessage(null)).toMatch(/nicht geklappt/);
	});
});
