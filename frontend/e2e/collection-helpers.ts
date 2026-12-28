import { expect, type Page } from '@playwright/test';

/** Small windows keep the metadata filters and the sorting in a panel. */
export async function openFilters(page: Page) {
	// The toggle exists in every window, so its panel decides whether it is needed.
	await expect(page.getByTestId('collection-filter-bar')).toBeVisible();
	const panel = page.getByTestId('metadata-filters');
	if (!(await panel.isVisible())) await page.getByTestId('advanced-filter-toggle').click();
	await expect(panel).toBeVisible();
}
