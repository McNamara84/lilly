import type { BrowserContext, Page } from '@playwright/test';
import { confirmQuestion, openFilters } from './collection-helpers';
import { expect, unauthenticatedTest as test } from './fixtures';
import { expectAllReachable } from './layout-helpers';
import { expectSyncState, queueOfflineChanges, waitForOfflineData } from './pwa-helpers';

test.skip(
	!process.env.PWA_UPDATE_CONTROL_TOKEN,
	'Run with npm run test:pwa:update to serve two production builds'
);
test.setTimeout(120_000);

test.beforeEach(async ({ page }, info) => {
	expect(
		(
			await page.request.post('/__pwa_test__/switch', {
				headers: { 'x-pwa-test-token': process.env.PWA_UPDATE_CONTROL_TOKEN! },
				data: { build: 'a' }
			})
		).ok()
	).toBe(true);
	expect(
		(
			await page.request.post('/api/v1/auth/login', {
				data: { email: `e2e-pwa-${info.project.name}-0@lilly.app`, password: 'e2e-pwa-password' }
			})
		).ok()
	).toBe(true);
	let previous = await (await page.request.get('/api/v1/me/collection?per_page=100')).json();
	while (previous.data.length) {
		for (const entry of previous.data)
			expect((await page.request.delete(`/api/v1/me/collection/${entry.id}`)).ok()).toBe(true);
		previous = await (await page.request.get('/api/v1/me/collection?per_page=100')).json();
	}
	const issues = await (await page.request.get('/api/v1/series/maddrax/issues?per_page=1')).json();
	expect(
		(
			await page.request.post('/api/v1/me/collection', {
				data: { issue_id: issues.data[0].id, notes: 'update fixture', condition_grade: 'Z1' }
			})
		).ok()
	).toBe(true);
	await page.goto('/collection');
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await waitForOfflineData(page);
	await expect
		.poll(() => page.evaluate(async () => (await caches.keys()).includes('lilly-app-pwa-test-a')))
		.toBe(true);
});

/** Deploys build B and waits until the open page of build A knows about it. */
async function offerBuildB(page: Page) {
	await page.request.post('/__pwa_test__/switch', {
		headers: { 'x-pwa-test-token': process.env.PWA_UPDATE_CONTROL_TOKEN! },
		data: { build: 'b' }
	});
	await page.evaluate(async () => {
		await (await navigator.serviceWorker.ready).update();
	});
	await expect(page.getByTestId('pwa-update-notice')).toBeVisible({ timeout: 20000 });
}

/**
 * Lets every synchronisation fail until `block-sync` leaves the storage, also after a reload.
 * WebKit sends the requests of a controlled page past `context.route`.
 */
async function blockSync(context: BrowserContext) {
	const block = () => {
		const originalFetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			if (localStorage.getItem('block-sync') && String(input).endsWith('/collection/sync'))
				throw new TypeError('Blocked by the test');
			return originalFetch(input, init);
		};
	};
	await context.addInitScript(block);
	for (const page of context.pages()) {
		await page.evaluate(block);
		await page.evaluate(() => localStorage.setItem('block-sync', 'yes'));
	}
}

test('updates from build A to B without losing queued data or breaking another open tab', async ({
	page,
	context
}) => {
	const second = await context.newPage();
	await second.goto('/collection');
	await expect(second.getByTestId('cover-card').first()).toBeVisible();
	await second.getByTestId('cover-card').first().click();
	await second.getByTestId('notes-textarea').fill('unsaved in old tab');
	await blockSync(context);
	await queueOfflineChanges(page, 1, 'create', 'survives update ');
	await offerBuildB(page);
	await page.getByRole('button', { name: 'Jetzt aktualisieren' }).click();
	await expect(page.getByTestId('collection-title')).toBeVisible();
	await expect(page.getByTestId('offline-status')).toContainText('1 Änderung wartet');
	await expect(second.getByTestId('notes-textarea')).toHaveValue('unsaved in old tab');
	expect(await page.evaluate(async () => caches.keys())).toContain('lilly-app-pwa-test-a');
	await page.evaluate(() => localStorage.removeItem('block-sync'));
	await page.getByTestId('offline-status-action').click();
	// Reload may interrupt a lease owner; another tab can reclaim it after at most 60 seconds.
	await expectSyncState(page, 'synchronized', 80_000);
	const entries = await (await page.request.get('/api/v1/me/collection?per_page=100')).json();
	expect(
		entries.data.filter((entry: { notes: string }) => entry.notes === 'survives update 0')
	).toHaveLength(1);
	await second.close();
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect
		.poll(() => page.evaluate(async () => (await caches.keys()).includes('lilly-app-pwa-test-a')))
		.toBe(false);
});

test('keeps build A usable after an interrupted update and allows retrying B', async ({ page }) => {
	await page.request.post('/__pwa_test__/switch', {
		headers: { 'x-pwa-test-token': process.env.PWA_UPDATE_CONTROL_TOKEN! },
		data: { build: 'b', failAssets: true }
	});
	await page.evaluate(async () => {
		const registration = await navigator.serviceWorker.ready;
		const failed = new Promise<void>((resolve) =>
			registration.addEventListener(
				'updatefound',
				() => {
					const installing = registration.installing!;
					installing.addEventListener('statechange', () => {
						if (installing.state === 'redundant') resolve();
					});
				},
				{ once: true }
			)
		);
		await registration.update();
		await failed;
	});
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await expect(page.getByTestId('pwa-update-notice')).toHaveCount(0);
	await offerBuildB(page);
	await page.getByRole('button', { name: 'Jetzt aktualisieren' }).click();
	await expect(page.getByTestId('collection-title')).toBeVisible();
});

test('protects same-tab edits and failed profile saves until persistence succeeds', async ({
	page
}) => {
	const original = await (await page.request.get('/api/v1/me/profile')).json();
	const dialogs: string[] = [];
	page.on('dialog', async (dialog) => {
		dialogs.push(dialog.message());
		await dialog.dismiss();
	});
	await offerBuildB(page);
	const update = page.getByRole('button', { name: 'Jetzt aktualisieren' });
	await page.getByTestId('cover-card').first().click();
	await page.getByTestId('condition-chip-Z3').click();
	// The sheet overlays the notice. Dispatch its real handler without closing the editor.
	await update.dispatchEvent('click');
	expect(dialogs).toHaveLength(1);
	expect(dialogs[0]).toContain('Ungespeicherte Eingaben');
	await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
	await page.keyboard.press('Escape');
	await confirmQuestion(page, 'Änderungen verwerfen?');
	await page.getByTestId('profile-link').click();
	const name = page.getByTestId('profile-display-name-input');
	await name.fill('x');
	await page.getByTestId('save-profile').click();
	await update.click();
	expect(dialogs).toHaveLength(2);
	await expect(name).toHaveValue('x');
	await page.evaluate(() => {
		const originalFetch = window.fetch.bind(window);
		// Fail exactly one save at the fetch boundary, including in service-worker-controlled WebKit.
		window.fetch = async (input, init) => {
			if (String(input).endsWith('/me/profile') && init?.method === 'PATCH') {
				window.fetch = originalFetch;
				return new Response(JSON.stringify({ error: 'Test fixture: profile save failed' }), {
					status: 503,
					headers: { 'Content-Type': 'application/json' }
				});
			}
			return originalFetch(input, init);
		};
	});
	try {
		await name.fill('Saved after update review');
		await page.getByTestId('save-profile').click();
		await expect(page.getByTestId('profile-message')).toContainText(
			'Die Profildaten konnten nicht gespeichert werden.'
		);
		await update.click();
		expect(dialogs).toHaveLength(3);
		await expect(name).toHaveValue('Saved after update review');
		await page.getByTestId('save-profile').click();
		await expect(page.getByTestId('profile-message')).toContainText('Profildaten gespeichert.');
		await update.click();
		await expect(page.getByTestId('pwa-update-notice')).toHaveCount(0);
		await expect(name).toHaveValue('Saved after update review');
		expect(dialogs).toHaveLength(3);
	} finally {
		expect(
			(
				await page.request.patch('/api/v1/me/profile', {
					data: { display_name: original.display_name, location: original.location }
				})
			).ok()
		).toBe(true);
	}
});

test('opens the collection offline before and after an update', async ({
	page,
	context,
	browserName
}) => {
	// See pwa-offline.spec.ts: Playwright WebKit cannot navigate a controlled page offline.
	test.skip(browserName === 'webkit', 'Offline navigation is not supported by Playwright WebKit');
	async function useOffline() {
		await context.setOffline(true);
		for (const path of ['/collection', '/collection/add?series=maddrax']) {
			await page.goto(path);
			await expect(page).toHaveURL(new RegExp(`${path.replace('?', '\\?')}$`));
			await expect(page.getByTestId('header-logout-button')).toBeVisible();
		}
		await page.goto('/collection');
		await page.getByTestId('cover-card').first().click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
		await context.setOffline(false);
	}

	// The server already delivers pages of build B, whose files build A does not have.
	await offerBuildB(page);
	await page.goto('/collection');
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await useOffline();

	await page.goto('/collection');
	await page.getByRole('button', { name: 'Jetzt aktualisieren' }).click();
	await expect(page.getByTestId('pwa-update-notice')).toHaveCount(0);
	await expect
		.poll(() => page.evaluate(async () => (await caches.keys()).includes('lilly-app-pwa-test-b')))
		.toBe(true);
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await useOffline();
});

test('keeps the filters usable below two notices on a small phone', async ({ page, context }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await offerBuildB(page);
	await context.setOffline(true);
	const update = page.getByTestId('pwa-update-notice');
	const connection = page.getByTestId('offline-status');
	await expect(connection).toHaveText('Offline');
	const [above, below] = [(await update.boundingBox())!, (await connection.boundingBox())!];
	expect(below.y).toBeGreaterThanOrEqual(above.y + above.height - 1);

	await openFilters(page);
	const bar = page.getByTestId('collection-filter-bar');
	await expect
		.poll(async () => (await bar.boundingBox())!.y)
		.toBeGreaterThanOrEqual(below.y + below.height - 1);
	await expectAllReachable(bar.locator('button:visible, select:visible, input:visible'));
	await context.setOffline(false);
});
