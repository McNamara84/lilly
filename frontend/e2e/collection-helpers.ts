import { expect, type Page } from '@playwright/test';

/** Small windows keep the metadata filters and the sorting in a panel. */
export async function openFilters(page: Page) {
	// The toggle exists in every window, so its panel decides whether it is needed.
	await expect(page.getByTestId('collection-filter-bar')).toBeVisible();
	const panel = page.getByTestId('metadata-filters');
	if (!(await panel.isVisible())) await page.getByTestId('advanced-filter-toggle').click();
	await expect(panel).toBeVisible();
}

/** Clicks beside the detail sheet, wherever it lies in the window. */
export async function clickBesideSheet(page: Page) {
	await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
	await page.mouse.click(10, 10);
}

/** Answers the question that an action opened. */
export async function confirmQuestion(page: Page, heading: string | RegExp) {
	const question = page.getByRole('alertdialog', { name: heading });
	await expect(question).toBeVisible();
	await question.getByTestId('confirm-button').click();
	await expect(question).toBeHidden();
}

/** Waits until the detail sheet is gone, together with its entry in the history. */
export async function expectSheetClosed(page: Page) {
	await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
	await expect
		.poll(() => page.evaluate(() => JSON.stringify(history.state)))
		.not.toContain('layer');
}

/** Removes the copy that the detail sheet shows. */
export async function deleteOpenCopy(page: Page) {
	await page.getByTestId('delete-button').click();
	await confirmQuestion(page, /entfernen\?$/);
	await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
}
