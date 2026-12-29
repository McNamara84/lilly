import { apiErrorFrom, UNREACHABLE, UserError } from '#lib/errors/index.js';
import { messageForCode } from '#lib/errors/messages.js';
import { pleaseWait } from '#lib/utils/waiting-time.js';

/** The user closed the browser dialog or let it expire. That is a normal outcome, not an error. */
export class PasskeyCancelled extends UserError {
	override name = 'PasskeyCancelled';

	constructor() {
		super('Der Vorgang wurde abgebrochen. Du kannst es erneut versuchen.');
	}
}

export class PasskeyError extends UserError {
	override name = 'PasskeyError';

	constructor(
		message: string,
		public readonly code?: string,
		public readonly status?: number,
		public readonly fields?: Record<string, string>
	) {
		super(message);
	}

	static async fromResponse(response: Response): Promise<PasskeyError> {
		const { code, fields, retry_after_seconds } = await apiErrorFrom(response);
		const message =
			response.status === 429
				? `Zu viele Versuche. ${pleaseWait(retry_after_seconds)}`
				: (messageForCode(code) ??
					(fields && 'Bitte überprüfe die markierten Felder.') ??
					messagesByStatus[response.status] ??
					GENERIC_MESSAGE);
		return new PasskeyError(message, code, response.status, fields);
	}
}

const GENERIC_MESSAGE = 'Das hat nicht geklappt. Bitte versuche es später erneut.';

const messagesByStatus: Record<number, string> = {
	401: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
	404: 'Dieser Passkey wurde nicht gefunden. Bitte lade die Seite neu.'
};

/** Failure before the server answered. An abort was requested by the page itself. */
export function networkRequestError(cause: unknown): Error {
	return isNamed(cause, 'AbortError')
		? new PasskeyCancelled()
		: new PasskeyError(UNREACHABLE, 'NETWORK');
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

function isNamed(cause: unknown, name: string): boolean {
	return (cause as { name?: unknown } | null)?.name === name;
}
