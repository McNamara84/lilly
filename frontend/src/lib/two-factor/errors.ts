import { apiErrorFrom, UNREACHABLE, UserError } from '#lib/errors/index.js';
import { messageForCode, messagesByCode } from '#lib/errors/messages.js';
import { pleaseWait } from '#lib/utils/waiting-time.js';

export class TwoFactorError extends UserError {
	override name = 'TwoFactorError';

	constructor(
		message: string,
		public readonly code?: string,
		public readonly status?: number
	) {
		super(message);
	}

	static offline(): TwoFactorError {
		return new TwoFactorError(UNREACHABLE, 'NETWORK');
	}

	static async fromResponse(response: Response): Promise<TwoFactorError> {
		const { code, retry_after_seconds } = await apiErrorFrom(response);
		return new TwoFactorError(
			messageFor(response.status, code, retry_after_seconds),
			code,
			response.status
		);
	}
}

function messageFor(status: number, code?: string, retryAfter?: number): string {
	if (status === 429) return `Zu viele Versuche. ${pleaseWait(retryAfter)}`;
	const own = messageForCode(code);
	if (own) return own;
	return status === 401
		? messagesByCode.SESSION_REQUIRED
		: 'Das hat nicht geklappt. Bitte versuche es später erneut.';
}
