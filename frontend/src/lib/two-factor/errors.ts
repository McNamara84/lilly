const GENERIC_MESSAGE = 'Das hat nicht geklappt. Bitte versuche es später erneut.';

const messagesByCode: Record<string, string> = {
	TWO_FACTOR_CODE_INVALID:
		'Dieser Code stimmt nicht oder wurde schon verwendet. Warte auf den nächsten Code in deiner App und prüfe, ob die Uhrzeit deines Geräts stimmt.',
	TWO_FACTOR_CODE_REQUIRED: 'Bitte gib zusätzlich einen Code aus deiner Authenticator-App ein.',
	TWO_FACTOR_CHALLENGE_INVALID:
		'Die Anmeldung ist abgelaufen oder es gab zu viele falsche Codes. Bitte gib dein Passwort erneut ein.',
	TWO_FACTOR_SETUP_INVALID: 'Die Einrichtung ist abgelaufen. Bitte starte sie erneut.',
	TWO_FACTOR_NOT_ENABLED:
		'Die Zwei-Faktor-Anmeldung ist inzwischen ausgeschaltet. Bitte lade die Seite neu.',
	TWO_FACTOR_PASSWORD_REQUIRED:
		'Dein Konto hat kein Passwort. Die Zwei-Faktor-Anmeldung ist deshalb nicht nötig.',
	RECENT_AUTH_REQUIRED: 'Bitte bestätige zuerst deine Anmeldung.'
};

export class TwoFactorError extends Error {
	constructor(
		message: string,
		public readonly code?: string,
		public readonly status?: number
	) {
		super(message);
		this.name = 'TwoFactorError';
	}

	static offline(): TwoFactorError {
		return new TwoFactorError(
			'LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.',
			'NETWORK'
		);
	}

	static async fromResponse(response: Response): Promise<TwoFactorError> {
		const body = (await response.json().catch(() => null)) as {
			code?: string;
			retry_after_seconds?: number;
		} | null;
		return new TwoFactorError(
			messageFor(response.status, body?.code, body?.retry_after_seconds),
			body?.code,
			response.status
		);
	}
}

function messageFor(status: number, code?: string, retryAfter?: number): string {
	if (status === 429)
		return retryAfter
			? `Zu viele Versuche. Bitte warte ${retryAfter} Sekunden.`
			: 'Zu viele Versuche. Bitte warte einen Moment.';
	if (code && messagesByCode[code]) return messagesByCode[code];
	return status === 401
		? 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.'
		: GENERIC_MESSAGE;
}

/** Message for a failed request that may, but does not have to, concern the second factor. */
export function twoFactorErrorMessage(cause: unknown, fallback = GENERIC_MESSAGE): string {
	if (cause instanceof TwoFactorError) return cause.message;
	const code = (cause as { code?: string } | null)?.code;
	return (code && messagesByCode[code]) || (cause instanceof Error && cause.message) || fallback;
}
