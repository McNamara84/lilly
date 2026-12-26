import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

test('a trade list is shared by link, stays up to date and disappears when disabled', async ({
	page,
	browser
}) => {
	const issues = await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=1');
	const issue = (await issues.json()).data[0] as { id: number; title: string };
	const created = await page.request.post('/api/v1/me/collection', {
		data: {
			issue_id: issue.id,
			status: 'duplicate',
			condition_grade: 'Z3',
			edition_label: 'E2E-Freigabe',
			notes: 'E2E-PRIVATE-NOTIZ'
		}
	});
	expect(created.status()).toBe(201);
	const entryId = (await created.json()).id as number;
	const visitorContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		await page.goto('/trades/offers');
		await page.getByTestId('list-share-summary').click();
		await expect(page.getByTestId('list-share-enabled')).not.toBeChecked();
		await page.getByTestId('list-share-enabled').check();
		await page.getByTestId('list-share-edition').uncheck();
		await page.getByTestId('list-share-condition').check();
		await page.getByTestId('list-share-save').click();
		await expect(page.getByTestId('list-share-message')).toHaveText('Freigabe gespeichert.');
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		const link = await page.getByTestId('list-share-link').inputValue();

		const visitor = await visitorContext.newPage();
		await visitor.goto(link);
		await expect(visitor.getByTestId('shared-list-heading')).toHaveText('Tauschliste');
		const entry = visitor
			.getByTestId('shared-list-entry')
			.filter({ hasText: issue.title })
			.filter({ hasText: 'Z3' });
		await expect(entry).toBeVisible();
		await expect(visitor.locator('body')).not.toContainText('E2E-');
		expect((await new AxeBuilder({ page: visitor }).analyze()).violations).toEqual([]);

		await page.request.patch(`/api/v1/me/collection/${entryId}`, { data: { status: 'owned' } });
		await visitor.reload();
		await expect(visitor.getByTestId('shared-list-heading')).toHaveText('Tauschliste');
		await expect(entry).toBeHidden();

		await page.getByTestId('list-share-enabled').uncheck();
		await page.getByTestId('list-share-save').click();
		await expect(page.getByTestId('list-share-link')).toBeHidden();
		await visitor.reload();
		await expect(visitor.getByTestId('shared-list-not-found')).toBeVisible();
	} finally {
		await visitorContext.close();
		await page.request.put('/api/v1/me/list-shares/trade', {
			data: { enabled: false, show_edition: false, show_condition: false }
		});
		await page.request.delete(`/api/v1/me/collection/${entryId}`);
	}
});
