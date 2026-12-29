import { expect, test, unauthenticatedTest } from './fixtures';

unauthenticatedTest(
	'web app manifest is installable and exposes maskable icons',
	async ({ request }) => {
		const response = await request.get('/manifest.webmanifest');
		expect(response.ok()).toBe(true);
		const manifest = (await response.json()) as {
			display: string;
			start_url: string;
			icons: { src: string; sizes: string; purpose?: string }[];
		};
		expect(manifest.display).toBe('standalone');
		expect(manifest.start_url).toBe('/collection');
		expect(manifest.icons.some((icon) => icon.sizes === '192x192')).toBe(true);
		expect(manifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);
		expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
	}
);

test('collection reloads offline and a merged create/edit syncs exactly once', async ({
	page,
	context,
	browserName
}) => {
	const marker = `Offline E2E ${Date.now()}`;
	let createdEntryId: number | null = null;

	try {
		await page.goto('/collection');
		await expect(page.getByTestId('collection-title')).toBeVisible();
		await page.evaluate(async () => {
			if (!('serviceWorker' in navigator)) throw new Error('Service workers are unavailable');
			await navigator.serviceWorker.ready;
		});
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						new Promise<number>((resolve, reject) => {
							const request = indexedDB.open('lilly-offline');
							// This readiness probe must not create an empty database before the
							// application's first open creates its object stores.
							request.onupgradeneeded = () => {
								request.transaction?.abort();
								resolve(0);
							};
							request.onerror = () => {
								if (request.error?.name === 'AbortError') resolve(0);
								else reject(request.error);
							};
							request.onsuccess = () => {
								const database = request.result;
								if (!database.objectStoreNames.contains('issues')) {
									database.close();
									resolve(0);
									return;
								}
								const transaction = database.transaction('issues', 'readonly');
								const count = transaction.objectStore('issues').count();
								count.onerror = () => reject(count.error);
								count.onsuccess = () => {
									database.close();
									resolve(count.result);
								};
							};
						})
				)
			)
			.toBeGreaterThan(0);

		// Visit both offline routes once while controlled so their route chunks are cached.
		await page.goto('/collection/add');
		await expect(page.getByTestId('add-title')).toBeVisible();
		await page.goto('/collection');
		await page.reload();
		await expect(page.getByTestId('collection-title')).toBeVisible();
		await context.setOffline(true);
		// Playwright WebKit reports an internal browser error when reloading a
		// service-worker-controlled page offline. Chromium and Firefox retain the
		// reload coverage; WebKit still exercises the complete offline write/sync flow.
		if (browserName !== 'webkit') {
			await page.reload();
			await expect(page.getByTestId('collection-title')).toBeVisible();
		}
		await expect(page.getByTestId('offline-status')).toContainText('Offline');

		await page.getByTestId('collection-fab').click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });
		const maddraxCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(maddraxCard.getByTestId('series-logo-image')).toHaveCSS('opacity', '1');
		await maddraxCard.click();
		await expect(page.getByTestId('series-status-grid')).toBeVisible();
		const missingCell = page
			.locator('[data-testid="series-status-cell"][data-status="missing"]')
			.first();
		await expect(missingCell).toBeVisible();
		const missingCellIndex = await missingCell.evaluate((element) =>
			Array.from(element.parentElement?.children ?? []).indexOf(element)
		);
		const targetCell = page.getByTestId('series-status-cell').nth(missingCellIndex);
		await missingCell.click();
		await page.getByTestId('status-owned').click();
		await page.getByTestId('notes-textarea').fill(`${marker} angelegt`);
		// A double click must neither store a second copy nor open the issue behind the button.
		await page.getByTestId('save-button').dblclick();
		await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
		await expect(page.getByTestId('toast')).toContainText('hinzugefügt');

		// Edit the still-local entry. This must merge into its create mutation.
		await targetCell.click();
		await page.getByTestId('notes-textarea').fill(`${marker} geändert`);
		await page.getByTestId('save-button').click();
		await expect(page.getByTestId('toast')).toContainText('aktualisiert');
		await expect(page.getByTestId('offline-status')).toContainText('ausstehend');

		await context.setOffline(false);
		await expect(page.getByTestId('offline-status')).toContainText('Synchronisiert', {
			timeout: 15000
		});

		const collection = await page.request.get('/api/v1/me/collection?per_page=100');
		expect(collection.ok()).toBe(true);
		const body = (await collection.json()) as {
			data: { id: number; notes: string | null }[];
		};
		const matches = body.data.filter((entry) => entry.notes?.startsWith(marker));
		expect(matches).toHaveLength(1);
		expect(matches[0].notes).toBe(`${marker} geändert`);
		createdEntryId = matches[0].id;
	} finally {
		await context.setOffline(false);
		if (createdEntryId !== null) {
			await expect
				.poll(
					async () => {
						const response = await page.request.delete(`/api/v1/me/collection/${createdEntryId}`);
						return [204, 404].includes(response.status()) ? 'removed' : `HTTP ${response.status()}`;
					},
					{ timeout: 10000 }
				)
				.toBe('removed');
		}
	}
});

test('routes that need a connection show a clear offline page instead of a browser error', async ({
	page,
	context,
	browserName
}) => {
	// Playwright WebKit cannot navigate a service-worker-controlled page offline (see above).
	test.skip(browserName === 'webkit', 'Offline navigation is not supported by Playwright WebKit');

	try {
		await page.goto('/collection');
		await expect(page.getByTestId('collection-title')).toBeVisible();
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const names = await caches.keys();
					for (const name of names) {
						if (await (await caches.open(name)).match('/offline.html')) return true;
					}
					return false;
				})
			)
			.toBe(true);

		await context.setOffline(true);
		await page.goto('/trades');
		await expect(page.getByRole('heading', { name: 'Offline nicht verfügbar' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Zur Sammlung' })).toBeVisible();
	} finally {
		await context.setOffline(false);
	}
});
