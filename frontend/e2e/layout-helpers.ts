import { expect, type Locator } from '@playwright/test';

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

/** Scrolls to each control that can be used and makes sure that nothing covers it there. */
export async function expectAllReachable(controls: Locator) {
	await expect(controls.first()).toBeVisible();
	const count = await controls.count();
	for (let index = 0; index < count; index++) {
		const control = controls.nth(index);
		if (await control.isDisabled()) continue;
		await control.scrollIntoViewIfNeeded();
		const name = (await control.getAttribute('data-testid')) ?? (await control.textContent());
		expect(await isReachable(control), name ?? '').toBe(true);
	}
}
