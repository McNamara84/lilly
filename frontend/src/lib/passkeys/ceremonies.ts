import type { LoginResponse } from '#lib/api/auth.js';
import {
	finishPasskeyAddition,
	finishPasskeyLogin,
	finishPasskeyReauthentication,
	finishPasskeyRecovery,
	finishPasskeyRegistration,
	startPasskeyAddition,
	startPasskeyLogin,
	startPasskeyReauthentication,
	startPasskeyRecovery,
	startPasskeyRegistration,
	type Passkey,
	type PasskeyRegistrationRequest
} from '#lib/api/passkeys.js';
import { createCredential, getCredential, passkeyAutofillSupported } from './browser.js';
import { PasskeyError } from './errors.js';

export async function registerWithPasskey(data: PasskeyRegistrationRequest): Promise<void> {
	const ceremony = await startPasskeyRegistration(data);
	const credential = await createCredential(ceremony.public_key);
	await finishPasskeyRegistration(ceremony.ceremony_id, credential);
}

export async function signInWithPasskey(): Promise<LoginResponse> {
	const ceremony = await startPasskeyLogin();
	const credential = await getCredential(ceremony.public_key);
	return finishSignIn(ceremony.ceremony_id, credential);
}

/** Confirm the current session again before a sensitive action. */
export async function confirmWithPasskey(): Promise<void> {
	const ceremony = await startPasskeyReauthentication();
	const credential = await getCredential(ceremony.public_key);
	try {
		await finishPasskeyReauthentication(ceremony.ceremony_id, credential);
	} catch (cause) {
		if (cause instanceof PasskeyError && cause.status === 401)
			throw new PasskeyError(
				'Deine Anmeldung konnte mit diesem Passkey nicht bestätigt werden.',
				cause.code,
				cause.status
			);
		throw cause;
	}
}

export async function addPasskey(name: string): Promise<Passkey> {
	const ceremony = await startPasskeyAddition();
	const credential = await createCredential(ceremony.public_key);
	return finishPasskeyAddition(ceremony.ceremony_id, credential, name || undefined);
}

export async function recoverWithPasskey(token: string, removeExisting: boolean): Promise<void> {
	const ceremony = await startPasskeyRecovery(token);
	const credential = await createCredential(ceremony.public_key);
	await finishPasskeyRecovery(ceremony.ceremony_id, credential, removeExisting);
}

/** Renew the offer this long before the server forgets the challenge. */
const RENEWAL_MARGIN_SECONDS = 120;

/**
 * Offer passkeys in the autofill list of the email field until the signal aborts. This is only a
 * convenience next to the button, so everything that goes wrong before the user picks a passkey
 * ends the offer silently. A rejected sign-in after that is reported through the promise.
 */
export async function offerPasskeyAutofill(signal: AbortSignal): Promise<LoginResponse | null> {
	if (!(await passkeyAutofillSupported())) return null;
	while (!signal.aborted) {
		const renewal = new AbortController();
		const stop = () => renewal.abort();
		signal.addEventListener('abort', stop, { once: true });
		let timer: ReturnType<typeof setTimeout> | undefined;
		let expired = false;
		let selected;
		try {
			await pageVisible(renewal.signal);
			const ceremony = await startPasskeyLogin(renewal.signal);
			timer = setTimeout(
				() => {
					expired = true;
					stop();
				},
				Math.max(ceremony.expires_in_seconds - RENEWAL_MARGIN_SECONDS, 30) * 1_000
			);
			selected = {
				id: ceremony.ceremony_id,
				credential: await getCredential(ceremony.public_key, {
					autofill: true,
					signal: renewal.signal
				})
			};
		} catch {
			if (expired) continue;
			return null;
		} finally {
			clearTimeout(timer);
			signal.removeEventListener('abort', stop);
		}
		return finishSignIn(selected.id, selected.credential);
	}
	return null;
}

/** Forgotten background tabs must not request new challenges forever. */
function pageVisible(signal: AbortSignal): Promise<void> {
	if (document.visibilityState === 'visible') return Promise.resolve();
	return new Promise((resolve, reject) => {
		const check = () => {
			if (document.visibilityState !== 'visible') return;
			document.removeEventListener('visibilitychange', check);
			resolve();
		};
		document.addEventListener('visibilitychange', check);
		signal.addEventListener(
			'abort',
			() => {
				document.removeEventListener('visibilitychange', check);
				reject(new Error('Offer ended'));
			},
			{ once: true }
		);
	});
}

async function finishSignIn(
	ceremonyId: string,
	credential: Parameters<typeof finishPasskeyLogin>[1]
): Promise<LoginResponse> {
	try {
		return await finishPasskeyLogin(ceremonyId, credential);
	} catch (cause) {
		if (cause instanceof PasskeyError && cause.status === 401)
			throw new PasskeyError(
				'Dieser Passkey gehört zu keinem LILLY-Konto oder wurde entfernt. Melde dich auf deinem bisherigen Weg an. Im Profil unter „Anmeldung und Sicherheit“ kannst du danach einen neuen Passkey anlegen.',
				cause.code,
				cause.status
			);
		throw cause;
	}
}
