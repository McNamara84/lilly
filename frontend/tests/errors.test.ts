import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	ApiError,
	apiErrorFrom,
	apiErrorFromBody,
	errorMessage,
	isNotFound,
	rejectedFields,
	UserError
} from '#lib/errors/index.js';
import { messagesByCode } from '#lib/errors/messages.js';

const SENTENCE = 'Der Tausch konnte nicht geladen werden.';
/** Codes that only repeat the status. The page says what did not work. */
const GENERIC = [
	'RATE_LIMITED',
	'conflict',
	'forbidden',
	'internal_error',
	'invalid_request',
	'method_not_allowed',
	'not_found',
	'payload_too_large',
	'unauthorized',
	'unsupported_media_type',
	'validation_failed'
];

function answer(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

describe('errorMessage', () => {
	it.each<[string, unknown, string]>([
		[
			'code with its own text',
			apiErrorFromBody(409, { error: 'x', code: 'entry_reserved_by_trade' }),
			messagesByCode.entry_reserved_by_trade
		],
		[
			'own text of a 429',
			apiErrorFromBody(429, { code: 'transfer_limit', retry_after_seconds: 86400 }),
			messagesByCode.transfer_limit
		],
		[
			'ended session',
			apiErrorFromBody(401, { error: 'x', code: 'unauthorized' }),
			'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.'
		],
		[
			'rate limit with a waiting time',
			apiErrorFromBody(429, { code: 'RATE_LIMITED', retry_after_seconds: 42 }),
			'Zu viele Anfragen. Bitte warte 42 Sekunden.'
		],
		[
			'rate limit without a waiting time',
			apiErrorFromBody(429, null),
			'Zu viele Anfragen. Bitte warte einen Moment.'
		],
		...[400, 413, 415, 422].map((status): [string, unknown, string] => [
			`status ${status}`,
			apiErrorFromBody(status, { error: 'x', code: 'invalid_request' }),
			`${SENTENCE} Bitte prüfe deine Eingaben.`
		]),
		['status 403', apiErrorFromBody(403, {}), `${SENTENCE} Dir fehlt die Berechtigung dafür.`],
		['status 404', apiErrorFromBody(404, {}), `${SENTENCE} Das gibt es nicht mehr.`],
		[
			'status 409',
			apiErrorFromBody(409, { code: 'conflict' }),
			`${SENTENCE} Der Stand hat sich inzwischen geändert. Bitte lade die Seite neu.`
		],
		[
			'status 500',
			apiErrorFromBody(500, { error: 'Internal server error', code: 'internal_error' }),
			`${SENTENCE} Bitte versuche es in ein paar Minuten erneut.`
		],
		['status 405', apiErrorFromBody(405, {}), `${SENTENCE} Bitte versuche es erneut.`],
		[
			'unknown code',
			apiErrorFromBody(404, { error: 'x', code: 'newer_than_this_page' }),
			`${SENTENCE} Das gibt es nicht mehr.`
		],
		[
			'code that is a property of every object',
			apiErrorFromBody(404, { code: 'constructor' }),
			`${SENTENCE} Das gibt es nicht mehr.`
		],
		[
			'lost connection',
			new TypeError('Failed to fetch'),
			`${SENTENCE} LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.`
		],
		[
			'timeout',
			new DOMException('signal timed out', 'TimeoutError'),
			`${SENTENCE} LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.`
		],
		['German text', new UserError('Die Sitzung wurde beendet.'), 'Die Sitzung wurde beendet.'],
		[
			'other browser error',
			new DOMException('The operation was aborted', 'DataError'),
			`${SENTENCE} Bitte versuche es erneut.`
		],
		['error of a library', new Error('Boom'), `${SENTENCE} Bitte versuche es erneut.`],
		['text', 'Boom', `${SENTENCE} Bitte versuche es erneut.`],
		['nothing', null, `${SENTENCE} Bitte versuche es erneut.`]
	])('explains: %s', (_, cause, expected) => {
		expect(errorMessage(cause, SENTENCE)).toBe(expected);
	});
});

describe('isNotFound', () => {
	it.each([
		[new ApiError(404, { code: 'not_found' }), true],
		[new ApiError(500, { code: 'internal_error' }), false],
		[new TypeError('Failed to fetch'), false],
		['offline', false],
		[null, false]
	])('takes %s for a missing content: %s', (cause, expected) => {
		expect(isNotFound(cause)).toBe(expected);
	});
});

describe('API errors', () => {
	it('keeps the details of an answer, but not its English text', async () => {
		const error = await apiErrorFrom(
			answer(400, {
				error: 'Validation failed',
				code: 'validation_failed',
				fields: { email: 'Invalid email format' }
			})
		);
		expect(error).toBeInstanceOf(ApiError);
		expect(error).toBeInstanceOf(UserError);
		expect(error).toMatchObject({
			status: 400,
			code: 'validation_failed',
			fields: { email: 'Invalid email format' }
		});
		expect(error.message).toBe('Das hat nicht geklappt. Bitte prüfe deine Eingaben.');
	});

	it('understands an answer of the proxy during a deployment', async () => {
		const error = await apiErrorFrom(new Response('<h1>Bad Gateway</h1>', { status: 502 }));
		expect(error).toMatchObject({ status: 502, code: undefined, fields: undefined });
		expect(errorMessage(error, SENTENCE)).toBe(
			`${SENTENCE} Bitte versuche es in ein paar Minuten erneut.`
		);
	});

	it.each([
		null,
		'text',
		[],
		{ code: 7, fields: ['email'], retry_after_seconds: '42' },
		{ code: null, fields: null }
	])('ignores details of the wrong type: %j', (body) => {
		expect(apiErrorFromBody(400, body)).toMatchObject({
			status: 400,
			code: undefined,
			fields: undefined,
			retry_after_seconds: undefined
		});
	});

	it('marks the refused fields without the English explanation', () => {
		const error = new ApiError(400, { fields: { email: 'Invalid email format' } });
		expect(rejectedFields(error)).toEqual({ email: 'Bitte prüfe diese Angabe.' });
		expect(rejectedFields(new ApiError(400))).toEqual({});
		expect(rejectedFields(null)).toEqual({});
	});

	it('has a German text for every code of the API', () => {
		const contract = JSON.parse(readFileSync('../docs/openapi.json', 'utf8'));
		const documented: string[] = contract.components.schemas.ApiError.properties.code.enum;
		expect(documented).toEqual(expect.arrayContaining(GENERIC));
		expect(Object.keys(messagesByCode).sort()).toEqual(
			documented.filter((code) => !GENERIC.includes(code)).sort()
		);
	});

	it.each(Object.entries(messagesByCode))('ends the text of %s with a full stop', (_, text) => {
		expect(text).toMatch(/^[A-ZÄÖÜ„].*\.$/);
	});
});
