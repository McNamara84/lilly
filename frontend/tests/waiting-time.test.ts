import { describe, expect, it } from 'vitest';
import { pleaseWait, waitingTime } from '#lib/utils/waiting-time.js';

describe('waitingTime', () => {
	it.each([
		[1, 'eine Sekunde'],
		[42, '42 Sekunden'],
		[59.2, 'eine Minute'],
		[60, 'eine Minute'],
		[61, '2 Minuten'],
		[900, '15 Minuten'],
		[3541, 'eine Stunde'],
		[3600, 'eine Stunde'],
		[3601, '2 Stunden'],
		[86400, '24 Stunden']
	])('describes %s seconds as "%s"', (seconds, text) => {
		expect(waitingTime(seconds)).toBe(text);
	});

	it.each([undefined, 0, Number.NaN, '42'])('asks for a moment if the time is %s', (seconds) => {
		expect(pleaseWait(seconds as number | undefined)).toBe('Bitte warte einen Moment.');
	});

	it('names a known waiting time', () => {
		expect(pleaseWait(42)).toBe('Bitte warte 42 Sekunden.');
	});
});
