import type { Locator } from '@playwright/test';

/** Whether the element is completely on screen and nothing lies on top of its centre. */
export function isReachable(locator: Locator): Promise<boolean> {
	return locator.evaluate((element) => {
		const { left, top, right, bottom } = element.getBoundingClientRect();
		const { clientWidth, clientHeight } = document.documentElement;
		return (
			left >= 0 &&
			top >= 0 &&
			right <= clientWidth &&
			bottom <= clientHeight &&
			element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
		);
	});
}
