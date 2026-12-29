import { isNetworkFailure } from '#lib/offline/network.js';
import { pleaseWait } from '#lib/utils/waiting-time.js';
import { messageForCode, messagesByCode } from './messages.js';

/** Its message is German and written for members. Only such messages reach the page. */
export class UserError extends Error {
	override name = 'UserError';
}

interface ApiErrorDetails {
	code?: string;
	fields?: Record<string, string>;
	retry_after_seconds?: number;
}

const GENERIC_MESSAGE = 'Das hat nicht geklappt.';
export const UNREACHABLE =
	'LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.';

/** The server refused a request. Its own text is English and is not kept. */
export class ApiError extends UserError {
	override name = 'ApiError';
	readonly code?: string;
	readonly fields?: Record<string, string>;
	readonly retry_after_seconds?: number;

	constructor(
		readonly status: number,
		details: ApiErrorDetails = {}
	) {
		super(explain(GENERIC_MESSAGE, status, details));
		this.code = details.code;
		this.fields = details.fields;
		this.retry_after_seconds = details.retry_after_seconds;
	}
}

/** Also understands answers without JSON, for example from the proxy during a deployment. */
export async function apiErrorFrom(response: Response): Promise<ApiError> {
	return apiErrorFromBody(response.status, await response.json().catch(() => null));
}

/** For answers that did not come through `fetch`, and for rejected sync results. */
export function apiErrorFromBody(status: number, body: unknown): ApiError {
	const { code, fields, retry_after_seconds } = (body ?? {}) as Record<string, unknown>;
	return new ApiError(status, {
		code: typeof code === 'string' ? code : undefined,
		fields:
			fields && typeof fields === 'object' && !Array.isArray(fields)
				? (fields as Record<string, string>)
				: undefined,
		retry_after_seconds: typeof retry_after_seconds === 'number' ? retry_after_seconds : undefined
	});
}

/** `fallback` is one German sentence that says what did not work. The next step is added. */
export function errorMessage(cause: unknown, fallback: string): string {
	if (cause instanceof ApiError) return explain(fallback, cause.status, cause);
	if (cause instanceof UserError) return cause.message;
	return `${fallback} ${isNetworkFailure(cause) ? UNREACHABLE : 'Bitte versuche es erneut.'}`;
}

/** The fields that the server refused. Its explanations are English, so all get the same German one. */
export function rejectedFields(cause: unknown): Record<string, string> {
	const fields = (cause as { fields?: Record<string, string> } | null)?.fields ?? {};
	return Object.fromEntries(
		Object.keys(fields).map((field) => [field, 'Bitte prüfe diese Angabe.'])
	);
}

function explain(sentence: string, status: number, details: ApiErrorDetails): string {
	const own = messageForCode(details.code);
	if (own) return own;
	if (status === 401) return messagesByCode.SESSION_REQUIRED;
	if (status === 429) return `Zu viele Anfragen. ${pleaseWait(details.retry_after_seconds)}`;
	return `${sentence} ${nextStep(status)}`;
}

function nextStep(status: number): string {
	switch (status) {
		case 400:
		case 413:
		case 415:
		case 422:
			return 'Bitte prüfe deine Eingaben.';
		case 403:
			return 'Dir fehlt die Berechtigung dafür.';
		case 404:
			return 'Das gibt es nicht mehr.';
		case 409:
			return 'Der Stand hat sich inzwischen geändert. Bitte lade die Seite neu.';
		default:
			return status >= 500
				? 'Bitte versuche es in ein paar Minuten erneut.'
				: 'Bitte versuche es erneut.';
	}
}

/** Whether the server says that there is nothing, or nothing for this user. */
export function isNotFound(cause: unknown): boolean {
	return (cause as { status?: number } | null)?.status === 404;
}
