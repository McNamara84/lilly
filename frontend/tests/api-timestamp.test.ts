import { describe, expect, it } from 'vitest';
import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

const shown = (value: string) => parseApiTimestamp(value).toLocaleString('de-DE');

describe('parseApiTimestamp', () => {
	it('runs in the fixed time zone the expectations rely on', () => {
		expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Europe/Berlin');
	});

	it.each([
		['winter', '2026-12-26T11:38:00', '26.12.2026, 12:38:00'],
		['summer', '2026-07-26T11:38:00', '26.7.2026, 13:38:00'],
		['the next day after midnight', '2026-12-31T23:30:00', '1.1.2027, 00:30:00'],
		['the hour skipped in spring', '2026-03-29T02:30:00', '29.3.2026, 04:30:00'],
		['fractional seconds', '2026-12-26T11:38:00.123456', '26.12.2026, 12:38:00']
	])('reads values without an offset as UTC: %s', (_, value, expected) => {
		expect(shown(value)).toBe(expected);
	});

	it.each([
		'2026-12-26T11:38:00Z',
		'2026-12-26T11:38:00.000Z',
		'2026-12-26T11:38:00+00:00',
		'2026-12-26T13:38:00+02:00',
		'2026-12-26T06:38:00-05:00'
	])('keeps the time zone a value already carries: %s', (value) => {
		expect(parseApiTimestamp(value).toISOString()).toBe('2026-12-26T11:38:00.000Z');
	});
});
