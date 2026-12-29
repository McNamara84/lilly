import type { Page } from '@playwright/test';
import { openFilters } from './collection-helpers';
import { expect, unauthenticatedTest as test } from './fixtures';
import { waitForOfflineData } from './pwa-helpers';

// The account is shared by all workers and measured by Lighthouse, so these tests only read.
const TOTAL = 200;

async function openCollection(page: Page) {
	const login = await page.request.post('/api/v1/auth/login', {
		data: { email: 'e2e-performance@lilly.app', password: 'e2e-pwa-password' }
	});
	expect(login.ok()).toBe(true);
	await page.goto('/collection');
	await expect(page.getByTestId('cover-card')).toHaveCount(100);
	await expect(page.getByTestId('collection-count')).toHaveText(`100 von ${TOTAL} Einträgen`);
}

async function scrollToLastEntry(page: Page) {
	await page.getByTestId('collection-count').scrollIntoViewIfNeeded();
	await expect(page.getByTestId('cover-card')).toHaveCount(TOTAL);
	await expect(page.getByTestId('collection-count')).toHaveText(`${TOTAL} von ${TOTAL} Einträgen`);
}

test('scrolling reaches the last entry and then the footer', async ({ page }) => {
	await openCollection(page);
	await scrollToLastEntry(page);

	await expect(page.getByTestId('collection-load-more')).toHaveCount(0);
	const footer = page.getByTestId('footer-privacy-link');
	await footer.scrollIntoViewIfNeeded();
	await expect(footer).toBeInViewport();
});

test('the keyboard continues with the first new entry', async ({ page }) => {
	// Otherwise the entries can load before the key press, which then opens the first new one.
	await page.addInitScript(() => Reflect.deleteProperty(window, 'IntersectionObserver'));
	await openCollection(page);

	await page.getByTestId('collection-load-more').focus();
	await page.keyboard.press('Enter');

	await expect(page.getByTestId('cover-card').nth(100)).toBeFocused();
	await expect(page.getByTestId('cover-card').nth(100)).toBeInViewport();
});

for (const [name, close] of [
	['Escape', (page: Page) => page.keyboard.press('Escape')],
	['the back button', (page: Page) => page.goBack()]
] as const) {
	test(`closing the details with ${name} returns to the same position`, async ({ page }) => {
		await openCollection(page);
		await scrollToLastEntry(page);
		const card = page.getByTestId('cover-card').nth(149);
		const position = () => card.evaluate((element) => element.getBoundingClientRect().top);
		await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
		await expect(card).toBeInViewport();
		// Rows get their real height only near the visible area, which can move the others.
		let before = NaN;
		await expect
			.poll(async () => {
				const previous = before;
				before = await position();
				return before === previous;
			})
			.toBe(true);

		await card.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
		await close(page);

		await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
		await expect(card).toBeInViewport();
		expect(Math.abs((await position()) - before)).toBeLessThanOrEqual(2);
	});
}

test('another order starts at its first entry', async ({ page }) => {
	await openCollection(page);
	await scrollToLastEntry(page);

	await openFilters(page);
	await page.getByLabel('Sortierung').selectOption('added');
	const close = page.getByTestId('close-filters');
	if (await close.isVisible()) await close.click();

	await expect(page).toHaveURL(/sort=added/);
	await expect(page.getByTestId('cover-card')).toHaveCount(100);
	await expect(page.getByTestId('cover-card').first()).toBeInViewport();
});

test('all entries are reachable offline', async ({ page, context, browserName }) => {
	test.setTimeout(60_000);
	await openCollection(page);
	await waitForOfflineData(page);
	// Loads the page once through the service worker, so that its files are stored.
	await page.reload();
	await expect(page.getByTestId('cover-card')).toHaveCount(100);

	await context.setOffline(true);
	// See pwa-offline.spec.ts: Playwright WebKit cannot reload a controlled page offline.
	if (browserName !== 'webkit') await page.reload();
	await expect(page.getByTestId('offline-status')).toContainText('Offline');
	await expect(page.getByTestId('cover-card')).toHaveCount(100);
	await scrollToLastEntry(page);
	await context.setOffline(false);
});
