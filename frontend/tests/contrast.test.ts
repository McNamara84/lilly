import { describe, expect, it } from 'vitest';
import { blend, contrastRatio, type Rgba } from '../test-support/contrast.js';

const WHITE: Rgba = [255, 255, 255, 1];
const BLACK: Rgba = [0, 0, 0, 1];
const BRAND: Rgba = [6, 182, 212, 1];

describe('contrast', () => {
	it.each([
		[WHITE, BRAND, 2.43],
		[BLACK, BRAND, 8.65],
		[WHITE, BLACK, 21],
		[BRAND, BRAND, 1]
	])('compares %j and %j in any order', (first, second, ratio) => {
		expect(contrastRatio(first, second)).toBeCloseTo(ratio, 2);
		expect(contrastRatio(second, first)).toBeCloseTo(ratio, 2);
	});

	it('puts a translucent colour on top of another one', () => {
		expect(blend([255, 255, 255, 0.6], BLACK)).toEqual([153, 153, 153, 1]);
		expect(blend([255, 255, 255, 0], BRAND)).toEqual(BRAND);
		expect(blend(WHITE, BRAND)).toEqual(WHITE);
	});

	it('keeps what still shines through', () => {
		const [red, green, blue, alpha] = blend([255, 0, 0, 0.5], [0, 0, 255, 0.5]);
		expect(alpha).toBeCloseTo(0.75);
		expect([red, green, blue]).toEqual([170, 0, 85]);
		expect(blend([255, 0, 0, 0], [0, 0, 255, 0])).toEqual([0, 0, 0, 0]);
	});
});
