import { describe, expect, it } from 'vitest';
import { isPossibleId } from '#lib/utils/route-id.js';

describe('isPossibleId', () => {
	it.each([1, 42, 4_294_967_295])('accepts %s', (id) => {
		expect(isPossibleId(id)).toBe(true);
	});

	it.each([0, -1, 1.5, NaN, Infinity, 4_294_967_296])('refuses %s', (id) => {
		expect(isPossibleId(id)).toBe(false);
	});
});
