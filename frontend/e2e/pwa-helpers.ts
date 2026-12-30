import { expect, type Page, type TestInfo } from '@playwright/test';
import type { CollectionEntry } from '../src/lib/api/collection';
import type { SyncState } from '../src/lib/offline/status.svelte';

/**
 * The state also exists while there is no line: waiting changes appear only after two seconds, so a
 * missing line does not prove that everything is synchronized.
 */
export async function expectSyncState(page: Page, state: SyncState, timeout = 15_000) {
	await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', state, { timeout });
}

/** Shows the notice about a new version without a second build. Call it before the page opens. */
export async function pretendUpdate(page: Page) {
	await page.addInitScript(() =>
		Object.defineProperty(ServiceWorkerRegistration.prototype, 'waiting', {
			get: () => ({ postMessage: () => undefined })
		})
	);
}

/** Signs in with an account of this worker that owns a single copy, and opens its collection. */
export async function openCollectionWithOneCopy(page: Page, info: TestInfo) {
	const email = `e2e-pwa-${info.project.name}-${info.parallelIndex}@lilly.app`;
	const login = await page.request.post('/api/v1/auth/login', {
		data: { email, password: 'e2e-pwa-password' }
	});
	expect(login.ok()).toBe(true);
	const previous = await page.request.get('/api/v1/me/collection?per_page=100');
	let body = await previous.json();
	while (body.data.length) {
		for (const entry of body.data)
			expect((await page.request.delete(`/api/v1/me/collection/${entry.id}`)).ok()).toBe(true);
		body = await (await page.request.get('/api/v1/me/collection?per_page=100')).json();
	}
	const issues = await (
		await page.request.get('/api/v1/series/maddrax/issues?per_page=100')
	).json();
	// Keep bulk queue tests independent of trade fixtures and other browser workers.
	const number =
		80 +
		['chromium', 'firefox', 'webkit', 'mobile-chrome'].indexOf(info.project.name) * 4 +
		info.parallelIndex;
	const issue = issues.data.find((item: { issue_number: number }) => item.issue_number === number);
	expect(issue).toBeDefined();
	expect(
		(
			await page.request.post('/api/v1/me/collection', {
				data: {
					issue_id: issue.id,
					status: 'owned',
					condition_grade: 'Z2',
					notes: 'baseline'
				}
			})
		).ok()
	).toBe(true);
	await page.goto('/collection');
	await expect(page.getByTestId('cover-card').first()).toBeVisible();
	await waitForOfflineData(page);
}

export async function waitForOfflineData(page: Page) {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await waitForStoredCatalogue(page);
}

/** Changes wait on the device only if it knows the issue. */
export async function waitForStoredCatalogue(page: Page) {
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<number>((resolve, reject) => {
						const open = indexedDB.open('lilly-offline');
						open.onupgradeneeded = () => {
							open.transaction?.abort();
							resolve(0);
						};
						open.onerror = () =>
							open.error?.name === 'AbortError' ? resolve(0) : reject(open.error);
						open.onsuccess = () => {
							const db = open.result;
							if (!db.objectStoreNames.contains('issues')) {
								db.close();
								resolve(0);
								return;
							}
							const transaction = db.transaction('issues');
							const count = transaction.objectStore('issues').count();
							count.onsuccess = () => resolve(count.result);
							transaction.oncomplete = () => db.close();
						};
					})
			)
		)
		.toBeGreaterThan(100);
}

/** Persist queue fixtures through the real schema; the application performs every sync. */
export async function queueOfflineChanges(
	page: Page,
	count: number,
	operation: 'create' | 'update',
	notes: string
) {
	return page.evaluate(
		async ({ count, operation, notes }) => {
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open('lilly-offline');
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			try {
				return await new Promise<string[]>((resolve, reject) => {
					const tx = db.transaction(['collection_entries', 'mutations'], 'readwrite');
					const store = tx.objectStore('collection_entries');
					const entries = store.getAll();
					const ids: string[] = [];
					entries.onsuccess = () => {
						const original = entries.result[0] as CollectionEntry & {
							user_id: number;
							key: string;
						};
						if (!original) {
							tx.abort();
							return;
						}
						for (let index = 0; index < count; index++) {
							const mutationId = crypto.randomUUID();
							ids.push(mutationId);
							const id = operation === 'create' ? -Date.now() - index : original.id;
							const changes = {
								notes: `${notes}${index}`,
								condition_grade: `Z${index % 5}`,
								status: (['owned', 'duplicate', 'wanted'] as const)[index % 3]
							};
							store.put({
								...original,
								...changes,
								id,
								key: `${original.user_id}:${id}`,
								sync_state: 'pending'
							});
							tx.objectStore('mutations').put({
								mutation_id: mutationId,
								user_id: original.user_id,
								operation,
								created_at: new Date(Date.now() + index).toISOString(),
								attempts: 0,
								last_error: null,
								...(operation === 'create'
									? {
											temp_entry_id: id,
											entry: { issue_id: original.issue_id, ...changes }
										}
									: { entry_id: id, base_revision: original.revision, changes })
							});
						}
					};
					tx.oncomplete = () => {
						window.dispatchEvent(new Event('lilly:offline-change'));
						resolve(ids);
					};
					tx.onabort = () => reject(tx.error ?? new Error('Missing fixture collection'));
				});
			} finally {
				db.close();
			}
		},
		{ count, operation, notes }
	);
}

/** Adds copies of the first conflict, for a list that is longer than the screen. */
export async function repeatConflict(page: Page, times: number) {
	await page.evaluate(async (times) => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const open = indexedDB.open('lilly-offline');
			open.onsuccess = () => resolve(open.result);
			open.onerror = () => reject(open.error);
		});
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction('conflicts', 'readwrite');
			const store = transaction.objectStore('conflicts');
			const conflicts = store.getAll();
			conflicts.onsuccess = () => {
				for (let index = 0; index < times; index++)
					store.put({ ...conflicts.result[0], mutation_id: crypto.randomUUID() });
			};
			transaction.oncomplete = () => resolve();
			transaction.onabort = () => reject(transaction.error);
		});
		db.close();
		window.dispatchEvent(new Event('lilly:offline-change'));
	}, times);
}
