import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

const MEMBER_CONTROLS = [
	'LILLY',
	'Feedback',
	'Übersicht',
	'Sammlung',
	'Tausch',
	'Nachrichten',
	'Profil',
	'Entdecken',
	/^Benachrichtigungen/,
	'Abmelden',
	/Modus wechseln$/
];

function control(page: Page, name: string | RegExp): Locator {
	return page
		.getByRole('banner')
		.getByRole('link', { name, exact: true })
		.or(page.getByRole('banner').getByRole('button', { name, exact: true }));
}

/** Whether the element is completely on screen and nothing lies on top of its centre. */
function isReachable(locator: Locator): Promise<boolean> {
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

for (const role of ['member', 'admin'] as const) {
	test.describe(`Header for a signed-in ${role}`, () => {
		test.beforeEach(async ({ page }, testInfo) => {
			// The worker account of the fixtures is an administrator.
			if (role === 'admin') return;
			await page.context().clearCookies();
			const login = await page.request.post('/api/v1/auth/login', {
				data: {
					email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
					password: 'e2e-partner-password'
				}
			});
			await expect(login).toBeOK();
		});

		// 767 and 768 are the two sides of the change from the bottom bar to the text links.
		for (const width of [320, 360, 393, 767, 768]) {
			test(`shows every control inside the viewport at ${width} px`, async ({ page }) => {
				await page.setViewportSize({ width, height: 640 });
				await page.goto('/trades');
				const expected = [
					// The text links have no extra entry for the target of the wordmark.
					...MEMBER_CONTROLS.filter((name) => width < 768 || name !== 'Übersicht'),
					...(role === 'admin' ? ['Admin'] : [])
				];
				await expect(control(page, 'Profil')).toBeVisible();
				await expect(page.getByTestId('admin-link')).toHaveCount(role === 'admin' ? 1 : 0);
				for (const name of expected) {
					await expect.poll(() => isReachable(control(page, name)), String(name)).toBe(true);
				}
				// Nothing else hides in the header, where this test would not notice it.
				await expect(
					page
						.getByRole('banner')
						.getByRole('link')
						.or(page.getByRole('banner').getByRole('button'))
				).toHaveCount(expected.length);
			});
		}
	});
}

test.describe('Navigation on a phone', () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await page.goto('/trades');
	});

	test('opens areas by touch position and by keyboard', async ({ page }) => {
		await expect(page.getByTestId('trades-link')).toHaveAttribute('aria-current', 'page');
		await page.getByTestId('messages-link').click();
		await expect(page).toHaveURL(/\/messages$/);
		await expect(page.getByTestId('messages-link')).toHaveAttribute('aria-current', 'page');

		await page.getByTestId('explore-link').focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/explore$/);
	});

	test('keeps the notifications on screen', async ({ page }) => {
		await control(page, /^Benachrichtigungen/).click();
		const popover = page.getByTestId('notification-popover');
		await expect(popover).toBeVisible();
		await expect(popover.getByText('Wird geladen')).toBeHidden();
		await expect.poll(() => isReachable(popover)).toBe(true);
	});

	test('does not cover the end of the page or the connection status', async ({ page }) => {
		// The connection status scrolls with the page, just below the header.
		const status = page.getByTestId('offline-status');
		await expect.poll(() => isReachable(status)).toBe(true);
		const footerLink = page.getByTestId('footer-imprint-link');
		// The list above the footer still grows while it loads.
		await expect
			.poll(async () => {
				await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
				return isReachable(footerLink);
			})
			.toBe(true);
		await expect(status).not.toBeInViewport();
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`has no accessibility violations in the ${colorScheme} theme`, async ({ page }) => {
			await page.emulateMedia({ colorScheme });
			await page.reload();
			await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
			await expect(page.getByTestId('main-navigation')).toBeVisible();
			expect((await new AxeBuilder({ page }).include('header').analyze()).violations).toEqual([]);
		});
	}
});
