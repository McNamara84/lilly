/** The user closed the browser dialog or let it expire. That is a normal outcome, not an error. */
export class PasskeyCancelled extends Error {
	constructor() {
		super('Der Vorgang wurde abgebrochen. Du kannst es erneut versuchen.');
		this.name = 'PasskeyCancelled';
	}
}

export class PasskeyError extends Error {
	constructor(
		message: string,
		public readonly code?: string,
		public readonly status?: number,
		public readonly fields?: Record<string, string>
	) {
		super(message);
		this.name = 'PasskeyError';
	}

	static async fromResponse(response: Response): Promise<PasskeyError> {
		const body = (await response.json().catch(() => null)) as {
			code?: string;
			fields?: Record<string, string>;
			retry_after_seconds?: number;
		} | null;
		const message =
			response.status === 429
				? retryMessage(body?.retry_after_seconds)
				: ((body?.code && messagesByCode[body.code]) ??
					(body?.fields && 'Bitte überprüfe die markierten Felder.') ??
					messagesByStatus[response.status] ??
					GENERIC_MESSAGE);
		return new PasskeyError(message, body?.code, response.status, body?.fields);
	}
}

const GENERIC_MESSAGE = 'Das hat nicht geklappt. Bitte versuche es später erneut.';

const messagesByCode: Record<string, string> = {
	PASSKEYS_UNAVAILABLE: 'Passkeys sind auf diesem Server nicht eingerichtet.',
	PASSKEY_CEREMONY_INVALID:
		'Der Vorgang ist abgelaufen oder wurde schon verwendet. Bitte starte ihn erneut.',
	PASSKEY_REJECTED: 'Der Passkey konnte nicht geprüft werden. Bitte versuche es erneut.',
	PASSKEY_NOT_DISCOVERABLE:
		'Dieses Gerät kann keinen Passkey speichern, der ohne E-Mail-Adresse funktioniert. Bitte nutze ein anderes Gerät oder einen Passwortmanager.',
	PASSKEY_USER_NOT_VERIFIED:
		'Das Gerät hat dich nicht per PIN, Fingerabdruck oder Gesicht bestätigt. Bitte richte dort eine Bildschirmsperre oder PIN ein.',
	PASSKEY_ALREADY_REGISTERED: 'Dieser Passkey gehört bereits zu deinem Konto.',
	PASSKEY_LIMIT_REACHED:
		'Du hast die Höchstzahl an Passkeys erreicht. Entferne zuerst einen, den du nicht mehr brauchst.',
	LAST_SIGN_IN_METHOD:
		'Das ist deine einzige Anmeldemöglichkeit. Füge zuerst einen weiteren Passkey hinzu.',
	REAUTH_METHOD_UNAVAILABLE: 'Für dieses Konto gibt es keinen Passkey.',
	PASSKEY_RECOVERY_INVALID:
		'Der Link ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte fordere einen neuen an.',
	RECENT_AUTH_REQUIRED: 'Bitte bestätige zuerst deine Anmeldung.',
	EMAIL_NOT_VERIFIED: 'Deine E-Mail-Adresse wurde noch nicht bestätigt.',
	PRIVACY_POLICY_CHANGED:
		'Die Datenschutzerklärung wurde geändert. Bitte lies sie erneut und stimme der aktuellen Version zu.'
};

const messagesByStatus: Record<number, string> = {
	401: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
	404: 'Dieser Passkey wurde nicht gefunden. Bitte lade die Seite neu.'
};

function retryMessage(seconds: number | undefined): string {
	return seconds
		? `Zu viele Versuche. Bitte warte ${seconds} Sekunden.`
		: 'Zu viele Versuche. Bitte warte einen Moment.';
}

/** Failure before the server answered. An abort was requested by the page itself. */
export function networkRequestError(cause: unknown): Error {
	return isNamed(cause, 'AbortError')
		? new PasskeyCancelled()
		: new PasskeyError(
				'LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.',
				'NETWORK'
			);
}

/** Translate a failure of `navigator.credentials`. */
export function browserError(cause: unknown): Error {
	// NotAllowedError covers a closed dialog, a timeout and "no matching passkey". Browsers do not
	// tell these apart on purpose.
	if (isNamed(cause, 'AbortError') || isNamed(cause, 'NotAllowedError'))
		return new PasskeyCancelled();
	if (isNamed(cause, 'InvalidStateError'))
		return new PasskeyError(
			'Auf diesem Gerät gibt es bereits einen Passkey für dein Konto.',
			'PASSKEY_ALREADY_REGISTERED'
		);
	if (isNamed(cause, 'SecurityError'))
		return new PasskeyError(
			'Passkeys funktionieren unter dieser Adresse nicht. Bitte öffne LILLY über die offizielle Adresse.'
		);
	if (isNamed(cause, 'NotSupportedError') || isNamed(cause, 'ConstraintError'))
		return new PasskeyError(
			'Dieses Gerät unterstützt keine passenden Passkeys. Bitte nutze ein anderes Gerät oder einen Passwortmanager.'
		);
	return new PasskeyError(
		'Der Browser konnte den Passkey nicht verwenden. Bitte versuche es erneut.'
	);
}

export function passkeyErrorMessage(cause: unknown): string {
	return cause instanceof PasskeyError || cause instanceof PasskeyCancelled
		? cause.message
		: GENERIC_MESSAGE;
}

function isNamed(cause: unknown, name: string): boolean {
	return (cause as { name?: unknown } | null)?.name === name;
}
