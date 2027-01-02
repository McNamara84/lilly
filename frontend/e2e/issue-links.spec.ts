import type { Page } from '@playwright/test';
import { expect, test, unauthenticatedTest } from './fixtures';

/** From the start page to the comments of an issue, only by following links. */
async function followLinksToIssues(page: Page, visitor = false) {
	const menu = page.getByRole('button', { name: 'Menü öffnen' });
	const mobile = visitor && (await menu.isVisible());
	const navigation = visitor
		? page.getByRole('navigation', { name: mobile ? 'Menü' : 'Hauptnavigation' })
		: page.getByTestId('explore-navigation');
	if (mobile) await menu.click();
	await page.getByTestId(mobile ? 'mobile-explore-link' : 'explore-link').click();
	await expect(
		page.getByRole('heading', { level: 1, name: visitor ? 'Öffentliche Sammlungen' : 'Entdecken' })
	).toBeVisible();
	if (!visitor) {
		await expect(
			page.getByRole('heading', { level: 2, name: 'Öffentliche Sammlungen' })
		).toBeVisible();
		await expect(page.getByTestId('series-card').filter({ hasText: 'Maddrax' })).toHaveAttribute(
			'href',
			'/series/maddrax'
		);
	}
	if (mobile) await menu.click();
	await navigation.getByRole('link', { name: 'Serien' }).click();
	await expect(page.getByTestId('series-title')).toBeVisible();
	await page.getByTestId('series-card').filter({ hasText: 'Maddrax' }).first().click();
	await expect(page).toHaveURL(/\/series\/maddrax\/?$/);
	if (mobile) await menu.click();
	await expect(navigation.getByRole('link', { name: 'Serien' })).toHaveAttribute(
		'aria-current',
		'page'
	);

	if (mobile) await page.keyboard.press('Escape');
	await page.getByTestId('issue-card').first().click();
	await expect(page).toHaveURL(/\/issues\/\d+$/);
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toBeVisible();
	const first = page.url();
	await expect(page.getByTestId('previous-issue-link')).toHaveCount(0);
	await page.getByTestId('next-issue-link').click();
	await expect(page).not.toHaveURL(first);
	await expect(page).toHaveURL(/\/issues\/\d+$/);
	await expect(page.getByTestId('novel-rating')).toBeVisible();
	await expect(page.getByTestId('novel-comments')).toBeVisible();

	await page.getByTestId('previous-issue-link').click();
	await expect(page).toHaveURL(first);
	await page.getByTestId('issue-series-link').click();
	await expect(page).toHaveURL(/\/series\/maddrax/);
}

unauthenticatedTest('a visitor finds an issue and its comments by links', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByTestId('public-home')).toBeVisible();
	await followLinksToIssues(page, true);
});

test('a member finds an issue and its comments by links', async ({ page }) => {
	await page.goto('/');
	// The links move once the account is known.
	await expect(page.getByTestId('main-navigation')).toBeVisible();
	await followLinksToIssues(page);
});

test('the detail sheet leads to the issue page and back to the collection', async ({ page }) => {
	await page.goto('/');
	await page.goto('/collection');
	await page.getByTestId('cover-card').first().click();
	const sheet = page.getByTestId('issue-detail-sheet');
	const title = await sheet.getByRole('heading', { level: 2 }).textContent();
	await sheet.getByRole('link', { name: 'Bewertungen und Kommentare' }).click();
	await expect(page).toHaveURL(/\/issues\/\d+$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title!.trim());
	await expect(page.getByTestId('novel-comments')).toBeVisible();

	await page.goBack();
	await expect(page).toHaveURL(/\/collection/);
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await expect(sheet).toBeHidden();
});
