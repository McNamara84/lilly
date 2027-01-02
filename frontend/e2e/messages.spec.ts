import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expectReadable } from './contrast';
import { expect, test } from './fixtures';
import { waitForStoredCatalogue } from './pwa-helpers';

/** The whole message is on screen, and neither the header nor the navigation lies on top of it. */
async function expectSeen(message: Locator, text: string | RegExp) {
	await expect(message).toHaveText(text);
	await expect(message).toBeInViewport({ ratio: 1 });
	const covered = await message.evaluate((element) => {
		const { left, top, right, bottom } = element.getBoundingClientRect();
		return [left + 4, (left + right) / 2]
			.flatMap((x) => [top + 2, bottom - 2].map((y) => document.elementFromPoint(x, y)))
			.filter((shown) => !element.contains(shown) && !shown?.contains(element))
			.map((shown) => shown?.outerHTML.slice(0, 120));
	});
	expect(covered).toEqual([]);
	await expect(message.locator('svg')).toBeVisible();
}

/** The free copies of an issue would otherwise depend on the other tests of the same worker. */
async function firstIssue(page: Page): Promise<{ id: number; title: string }> {
	const response = await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=1');
	return (await response.json()).data[0];
}

test.describe('Messages next to the used button on a small phone', () => {
	test.use({ viewport: { width: 375, height: 667 } });

	test('the profile tells the result at each button', async ({ page }) => {
		const profile = await (await page.request.get('/api/v1/me/profile')).json();
		try {
			await page.goto('/profile');
			await page.getByTestId('profile-avatar-input').setInputFiles({
				name: 'avatar.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('kein Bild')
			});
			await expectSeen(
				page.getByTestId('avatar-message'),
				'Bitte wähle ein JPEG-, PNG- oder WebP-Bild.'
			);

			await page.getByTestId('profile-location-input').fill('Potsdam');
			await page.getByTestId('save-profile').click();
			await expectSeen(page.getByTestId('profile-message'), 'Profildaten gespeichert.');

			await page.getByTestId('collection-public-toggle').click();
			await page.getByTestId('save-visibility').click();
			await expectSeen(page.getByTestId('visibility-message'), 'Sichtbarkeit gespeichert.');
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		} finally {
			await page.request.patch('/api/v1/me/profile', {
				data: { display_name: profile.display_name, location: profile.location }
			});
			await page.request.patch('/api/v1/me/profile/visibility', {
				data: {
					profile_public: profile.profile_public,
					collection_public: profile.collection_public
				}
			});
		}
	});

	test('the import explains a file with other columns', async ({ page }) => {
		await page.goto('/collection/import');
		const file = page.getByTestId('collection-import-file');
		// Playwright also fills a field that is still locked, but the page ignores that.
		await expect(file).toBeEnabled();
		await file.setInputFiles({
			name: 'bestand.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from('Nummer;Titel\n1;Der Gott aus dem Eis\n')
		});
		await page.getByTestId('collection-import-preview').click();
		await expectSeen(
			page.getByTestId('preview-message'),
			'Die CSV-Spalten entsprechen nicht der LILLY-Vorlage.'
		);
	});

	test('a selection of wishes tells how many were added', async ({ page }) => {
		let created: number[] = [];
		try {
			await page.goto('/trades/wanted/add');
			await page.getByTestId('series-select').selectOption('maddrax');
			const free = page.getByTestId('candidate-item').getByRole('checkbox', { disabled: false });
			await free.nth(3).check();
			await free.nth(4).check();
			const answer = page.waitForResponse((response) => response.request().method() === 'POST');
			await page.getByTestId('add-selection').click();
			created = (await (await answer).json()).created.map((entry: { id: number }) => entry.id);
			await expectSeen(page.getByTestId('selection-message'), '2 Hefte hinzugefügt.');
		} finally {
			for (const id of created) await page.request.delete(`/api/v1/me/collection/${id}`);
		}
		expect(created).toHaveLength(2);
	});
});

test.describe('Messages about a lost connection on a small phone', () => {
	// Requests of the service worker cannot be interrupted here.
	test.use({ viewport: { width: 375, height: 667 }, serviceWorkers: 'block' });

	test('a change waits on the device, and the same button sends it later', async ({ page }) => {
		const issue = await firstIssue(page);
		const created = await page.request.post('/api/v1/me/collection', {
			data: { issue_id: issue.id, status: 'owned', condition_grade: 'Z2', copy_number: 90 }
		});
		expect(created.status()).toBe(201);
		const { id } = await created.json();
		const savedNote = async () => {
			const answer = await page.request.get(
				`/api/v1/me/collection?issue_id=${issue.id}&per_page=100`
			);
			const entries: { id: number; notes: string | null }[] = (await answer.json()).data;
			return entries.find((entry) => entry.id === id)?.notes;
		};
		try {
			await page.goto(`/issues/${issue.id}`);
			const panel = page.getByTestId('issue-detail-collection-panel');
			const notes = panel.getByLabel('Notizen');
			await expect(notes).toBeVisible();
			const copy = panel.getByRole('button', { name: 'Exemplar 90' });
			if (await copy.count()) await copy.click();
			await notes.fill('Aufkleber auf der Rückseite');

			await page.route('**/api/v1/me/collection/sync', (route) => route.abort());
			const save = panel.getByRole('button', { name: 'Speichern' });
			await save.click();
			await expectSeen(
				page.getByTestId('entry-message'),
				'Auf diesem Gerät gespeichert. LILLY überträgt die Änderung automatisch, sobald es geht.'
			);
			await expect(notes).toHaveValue('Aufkleber auf der Rückseite');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(issue.title);
			expect(await savedNote()).toBeFalsy();

			await page.unroute('**/api/v1/me/collection/sync');
			await save.click();
			await expectSeen(page.getByTestId('entry-message'), 'Gespeichert.');
			expect(await savedNote()).toBe('Aufkleber auf der Rückseite');
		} finally {
			await page.request.delete(`/api/v1/me/collection/${id}`);
		}
	});

	test('a new copy waits for the server without being offered again', async ({ page }) => {
		const issue = await firstIssue(page);
		const note = 'Nur einmal hinzugefügt';
		const added = async () => {
			const answer = await page.request.get(
				`/api/v1/me/collection?issue_id=${issue.id}&per_page=100`
			);
			const entries: { id: number; notes: string | null }[] = (await answer.json()).data;
			return entries.filter((entry) => entry.notes === note);
		};
		try {
			await page.goto(`/issues/${issue.id}`);
			await waitForStoredCatalogue(page);
			const panel = page.getByTestId('issue-detail-collection-panel');
			await expect(panel.getByLabel('Notizen')).toBeVisible();
			const another = panel.getByRole('button', { name: '+ Weiteres Exemplar' });
			if (await another.count()) await another.click();
			await panel.getByLabel('Notizen').fill(note);

			await page.route('**/api/v1/me/collection/sync', (route) =>
				route.fulfill({ status: 500, json: { error: 'Test', code: 'internal_error' } })
			);
			const add = panel.getByRole('button', { name: 'Zur Sammlung hinzufügen' });
			await add.click();
			await expectSeen(
				page.getByTestId('entry-message'),
				'Auf diesem Gerät gespeichert. LILLY überträgt die Änderung automatisch, sobald es geht.'
			);
			await expect(add).toHaveCount(0);
			expect(await added()).toHaveLength(0);

			await page.unroute('**/api/v1/me/collection/sync');
			await expect.poll(async () => (await added()).length, { timeout: 15_000 }).toBe(1);
		} finally {
			for (const { id } of await added()) await page.request.delete(`/api/v1/me/collection/${id}`);
		}
	});
});

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(`Missing pages, ${colorScheme}`, () => {
		test.use({ colorScheme, reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });

		test('an unknown address leads back into LILLY', async ({ page }) => {
			const response = await page.goto('/gibt-es-nicht');
			expect(response?.status()).toBe(404);
			await expect(page).toHaveTitle('Seite nicht gefunden – LILLY');
			await expect(page.getByRole('heading')).toHaveText(['Seite nicht gefunden']);
			await expect(page.getByText('Not Found')).toHaveCount(0);
			// Restoring the session replaces the dark guest footer. With reduced motion
			// the links must switch colour in the same frame as the background.
			for (const link of ['footer-imprint-link', 'footer-privacy-link']) {
				await expect(page.getByTestId(link)).toHaveCSS('transition-duration', '0s');
			}
			await expectReadable(page);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page.getByRole('main').getByRole('link', { name: 'Entdecken' }).click();
			await expect(page).toHaveURL(/\/explore$/);
		});

		test('an unknown conversation offers no input', async ({ page }) => {
			await page.goto('/messages/999999');
			await expect(page.getByTestId('thread-not-found')).toBeVisible();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(
				'Unterhaltung nicht gefunden'
			);
			await expect(page.getByRole('textbox')).toHaveCount(0);
			await expect(page.getByText('Noch keine Nachrichten')).toHaveCount(0);
			await expectReadable(page);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		});
	});
}
