import type { Page } from '@playwright/test';
import { expect, test, unauthenticatedTest } from './fixtures';
import { openFilters } from './collection-helpers';
import { expectAllReachable, isReachable } from './layout-helpers';
import {
	expectSyncState,
	openCollectionWithOneCopy,
	pretendUpdate,
	queueOfflineChanges,
	repeatConflict,
	waitForOfflineData
} from './pwa-helpers';

const WEBKIT_REASON = 'Offline navigation is not supported by Playwright WebKit';

async function chooseTheme(page: Page, name: 'System' | 'Hell' | 'Dunkel') {
	await page.getByTestId('theme-button').click();
	await page.getByRole('radio', { name }).check();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('theme-menu')).toBeHidden();
	await expect(page.getByTestId('theme-button')).toHaveAccessibleName(
		`Farbschema, aktuell ${name}`
	);
}

const theme = (page: Page) => page.locator('html');

unauthenticatedTest.describe('Colour scheme', () => {
	unauthenticatedTest.use({ colorScheme: 'light' });

	unauthenticatedTest(
		'stays for later visits and other tabs',
		async ({ page, context, browser }) => {
			await page.goto('/login');
			await expect(theme(page)).toHaveAttribute('data-theme', 'light');
			const other = await context.newPage();
			await other.goto('/privacy');

			await chooseTheme(page, 'Dunkel');
			await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
			await expect(theme(other)).toHaveAttribute('data-theme', 'dark');
			await page.reload();
			await expect(theme(page)).toHaveAttribute('data-theme', 'dark');

			const later = await browser.newContext({
				baseURL: new URL(page.url()).origin,
				colorScheme: 'light',
				storageState: await context.storageState()
			});
			const laterPage = await later.newPage();
			await laterPage.goto('/login');
			await expect(theme(laterPage)).toHaveAttribute('data-theme', 'dark');
			await later.close();
		}
	);

	unauthenticatedTest('follows the system without a choice', async ({ page }) => {
		await page.goto('/login');
		await chooseTheme(page, 'Hell');
		await page.emulateMedia({ colorScheme: 'dark' });
		await expect(theme(page)).toHaveAttribute('data-theme', 'light');
		await chooseTheme(page, 'System');
		await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
		await page.emulateMedia({ colorScheme: 'light' });
		await expect(theme(page)).toHaveAttribute('data-theme', 'light');
	});

	unauthenticatedTest('applies before the application starts', async ({ page }) => {
		// Without its scripts, the page shows what a visitor sees first.
		await page.route('**/_app/immutable/**/*.js', (route) => route.abort());
		await page.addInitScript(() => localStorage.setItem('lilly-theme', 'dark'));
		await page.goto('/login');
		await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
		const brightness = await page.evaluate(() => {
			const { backgroundColor } = getComputedStyle(document.body);
			return Math.max(...backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number));
		});
		expect(brightness).toBeLessThan(64);
	});
});

test.describe('Offline pages', () => {
	test('open directly after a single visit to the overview', async ({
		page,
		context,
		browserName
	}) => {
		test.skip(browserName === 'webkit', WEBKIT_REASON);
		await page.goto('/');
		await waitForOfflineData(page);
		await context.setOffline(true);

		for (const [path, testid] of [
			['/collection', 'cover-card'],
			['/collection?status=owned', 'cover-card'],
			['/collection/add', 'series-card'],
			['/collection/add?series=maddrax', 'series-status-cell'],
			['/', 'stats-row']
		]) {
			await page.goto(path);
			await expect(page.getByTestId(testid).first(), path).toBeVisible();
			await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
			expect(page.url()).toBe(new URL(path, page.url()).href);
			await expectSyncState(page, 'offline');
		}
		await page.goto('/collection/');
		await expect(page.getByTestId('cover-card').first()).toBeVisible();
		await expect(page).toHaveURL(/\/collection$/);

		await page.goto('/login');
		await expect(page.getByTestId('stats-row')).toBeVisible();
		expect(new URL(page.url()).pathname).toBe('/');
	});

	unauthenticatedTest('show the login form to visitors', async ({ page, context, browserName }) => {
		unauthenticatedTest.skip(browserName === 'webkit', WEBKIT_REASON);
		await page.goto('/login');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await context.setOffline(true);
		await page.goto('/login');
		await expect(page.getByTestId('login-form')).toBeVisible();
		expect(new URL(page.url()).pathname).toBe('/login');
	});
});

unauthenticatedTest(
	'visitors never see the line about the connection',
	async ({ page, context }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await page.goto('/register');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const height = async () => (await page.getByTestId('sync-status').boundingBox())!.height;
		expect(await height()).toBe(0);
		await context.setOffline(true);
		await expectSyncState(page, 'offline');
		expect(await height()).toBe(0);
		await context.setOffline(false);
	}
);

for (const width of [320, 375]) {
	test(`the line covers no control at ${width} px`, async ({ page, context }) => {
		test.setTimeout(60_000);
		await page.setViewportSize({ width, height: 640 });
		const issues = await page.request.get('/api/v1/series/maddrax/issues?per_page=1');
		for (const path of [
			'/collection',
			'/collection/add?series=maddrax',
			`/issues/${(await issues.json()).data[0].id}`,
			'/profile'
		]) {
			await page.goto(path);
			await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
			await page.waitForLoadState('networkidle');
			await context.setOffline(true);
			await expect(page.getByTestId('offline-status')).toBeVisible();
			const covered = await page.evaluate(() => {
				const controls = [
					...document.querySelectorAll<HTMLElement>(
						'main a, main button, main input, main select, main textarea'
					)
				].filter((element) => element.checkVisibility() && !element.matches(':disabled, .sr-only'));
				// The first and last ones pass the header and the bottom bar. More would only take time.
				return [...controls.slice(0, 40), ...controls.slice(-20)].flatMap((element) => {
					// From below and from above, like the keyboard in both directions.
					return [document.documentElement.scrollHeight, 0].flatMap((start) => {
						window.scrollTo(0, start);
						element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
						const { left, top, right, bottom } = element.getBoundingClientRect();
						const covering = document
							.elementFromPoint((left + right) / 2, (top + bottom) / 2)
							?.closest('header, [data-testid="sync-status"]');
						return covering ? [element.outerHTML.slice(0, 120)] : [];
					});
				});
			});
			expect(covered, path).toEqual([]);
			await context.setOffline(false);
			await expectSyncState(page, 'synchronized');
		}
	});
}

unauthenticatedTest.describe('Synchronisation', () => {
	unauthenticatedTest.beforeEach(({ page }, info) => openCollectionWithOneCopy(page, info));

	unauthenticatedTest('reports a failure until the next attempt succeeds', async ({ page }) => {
		// WebKit does not reliably route requests of controlled pages through page.route.
		await page.evaluate(() => {
			const target = window as Window & { syncWorks?: boolean };
			const originalFetch = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				if (!target.syncWorks && String(input).endsWith('/collection/sync'))
					return new Response(JSON.stringify({ error: 'Test fixture: synchronisation failed' }), {
						status: 503,
						headers: { 'Content-Type': 'application/json' }
					});
				return originalFetch(input, init);
			};
		});
		await queueOfflineChanges(page, 1, 'create', 'after a failure ');
		await expectSyncState(page, 'error');
		const line = page.getByTestId('offline-status');
		await expect(line).toContainText('Synchronisierung fehlgeschlagen · 1 Änderung wartet');

		await page.evaluate(() => {
			(window as Window & { syncWorks?: boolean }).syncWorks = true;
		});
		// The next automatic attempt may be faster.
		await page
			.getByTestId('offline-status-action')
			.click({ timeout: 2_000 })
			.catch(() => undefined);
		await expect(line).toHaveText('Alles synchronisiert');
		await expect(line).toHaveCount(0);
		await expectSyncState(page, 'synchronized');
	});

	unauthenticatedTest('loads changes from other devices on request', async ({ page, context }) => {
		await page.getByTestId('profile-link').click();
		const time = page.getByTestId('last-synced').locator('time');
		const before = await time.getAttribute('datetime');
		const { data } = await (
			await page.request.get('/api/v1/series/maddrax/issues?per_page=1')
		).json();
		const response = await page.request.post('/api/v1/me/collection', {
			data: { issue_id: data[0].id, status: 'owned', condition_grade: 'Z1', notes: 'elsewhere' }
		});
		expect(response.ok()).toBe(true);

		await page.getByTestId('synchronize-button').click();
		await expect(page.getByTestId('synchronize-message')).toHaveText(
			'Deine Sammlung ist auf dem neuesten Stand.'
		);
		await expect(time).not.toHaveAttribute('datetime', before!);

		await context.setOffline(true);
		await expectSyncState(page, 'offline');
		await page.getByTestId('collection-link').click();
		await expect(page.getByTestId('cover-card')).toHaveCount(2);
		await context.setOffline(false);
	});
});

for (const [width, height] of [
	[320, 568],
	[667, 375]
]) {
	unauthenticatedTest(
		`two notices leave filters and conflicts usable at ${width} × ${height}`,
		async ({ page, context }, info) => {
			await pretendUpdate(page);
			await page.setViewportSize({ width, height });
			await openCollectionWithOneCopy(page, info);
			await expect(page.getByTestId('pwa-update-notice')).toBeVisible();

			await context.setOffline(true);
			await expect(page.getByTestId('offline-status')).toBeVisible();
			await openFilters(page);
			await expectAllReachable(
				page
					.getByTestId('collection-filter-bar')
					.locator('button:visible, select:visible, input:visible')
			);
			await page.getByTestId('close-filters').click();

			await queueOfflineChanges(page, 1, 'update', 'local ');
			const [entry] = (await (await page.request.get('/api/v1/me/collection')).json()).data;
			const changed = await page.request.patch(`/api/v1/me/collection/${entry.id}`, {
				data: { notes: 'server version', base_revision: entry.revision }
			});
			expect(changed.ok()).toBe(true);
			await context.setOffline(false);
			await expectSyncState(page, 'conflict');
			await repeatConflict(page, 2);
			await expect(page.getByTestId('offline-status')).toContainText('3 Konflikte');
			await page.getByTestId('offline-status-action').click();
			await expectAllReachable(page.getByTestId('conflict-panel').getByRole('button'));
		}
	);
}

test('the keyboard skips the navigation on every page', async ({ page, browserName }) => {
	test.skip(
		browserName === 'webkit',
		'Tab only reaches links after a change in the settings of Safari'
	);
	await page.goto('/collection');
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	const skipLink = page.getByTestId('skip-link');
	await expect(skipLink).not.toBeInViewport();
	await page.keyboard.press('Tab');
	await expect(skipLink).toBeFocused();
	expect(await isReachable(skipLink)).toBe(true);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('main')).toBeFocused();
	await expect(page).toHaveURL(/\/collection$/);
	await page.keyboard.press('Tab');
	const isFirstControl = () =>
		page.evaluate(
			() =>
				document.activeElement ===
				[...document.querySelectorAll('main a, main button, main input, main select')].find(
					(element) => element.checkVisibility()
				)
		);
	expect(await isFirstControl()).toBe(true);

	await page.getByTestId('trades-link').click();
	await expect(page).toHaveTitle(/Tausch.*LILLY/);
	await page.keyboard.press('Tab');
	await expect(skipLink).toBeFocused();
});

test('a series opens the page of an issue number and keeps it', async ({ page }) => {
	await page.goto('/series/john-sinclair');
	const heading = page.getByTestId('issues-heading');
	await expect(heading).toHaveText(/^Hefte, Seite 1 von \d+$/);
	await page.getByLabel('Heft Nr.').fill('90');
	await page.getByRole('button', { name: 'Zeigen' }).click();
	await expect(page).toHaveURL(/\/series\/john-sinclair\?page=2$/);
	await expect(heading).toHaveText(/^Hefte, Seite 2 von \d+$/);
	const card = page.getByTestId('issue-card').filter({ hasText: /Nr\. 90\b/ });
	await expect(card).toBeFocused();
	await expect.poll(() => isReachable(card)).toBe(true);

	await page.reload();
	await expect(heading).toHaveText(/^Hefte, Seite 2 von \d+$/);
	await expect(card).toBeVisible();

	await page.goBack();
	await expect(page).toHaveURL(/\/series\/john-sinclair$/);
	await expect(heading).toHaveText(/^Hefte, Seite 1 von \d+$/);
	await expect(card).toHaveCount(0);

	await page.getByTestId('pagination').getByRole('button', { name: 'Weiter' }).click();
	await expect(heading).toHaveText(/^Hefte, Seite 2 von \d+$/);
	await expect(heading).toBeFocused();
	await expect(heading).toBeInViewport();
});
