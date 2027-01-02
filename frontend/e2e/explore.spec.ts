import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

test('a public collection can be discovered until its owner hides it', async ({
	page,
	browser,
	anonymousRequest
}) => {
	const profile = (await (await page.request.get('/api/v1/me/profile')).json()) as {
		id: number;
		display_name: string;
		profile_public: boolean;
		collection_public: boolean;
	};
	const setVisibility = async (profile_public: boolean, collection_public: boolean) => {
		const response = await page.request.patch('/api/v1/me/profile/visibility', {
			data: { profile_public, collection_public }
		});
		expect(response.ok()).toBe(true);
	};
	const search = `/explore?q=${encodeURIComponent(profile.display_name)}`;
	const visitorContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		await setVisibility(true, true);
		const visitor = await visitorContext.newPage();
		await visitor.goto('/login');
		const menu = visitor.getByRole('button', { name: 'Menü öffnen' });
		if (await menu.isVisible()) await menu.click();
		await visitor.getByRole('link', { name: 'Sammlungen', exact: true }).click();
		await expect(
			visitor.getByRole('heading', { level: 1, name: 'Öffentliche Sammlungen' })
		).toBeVisible();
		await visitor.getByTestId('collector-search').fill(profile.display_name);
		await visitor.getByRole('button', { name: 'Suchen' }).click();
		const collectionLink = visitor.locator(`a[href="/users/${profile.id}/collection"]`);
		await expect(collectionLink).toBeVisible();
		expect((await new AxeBuilder({ page: visitor }).analyze()).violations).toEqual([]);
		await collectionLink.click();
		await expect(visitor).toHaveURL(new RegExp(`/users/${profile.id}/collection/?$`));
		await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();

		// Either switch alone is enough to leave the list.
		for (const [profilePublic, collectionPublic] of [
			[false, true],
			[true, false]
		]) {
			await setVisibility(profilePublic, collectionPublic);
			await visitor.goto(search);
			await expect(visitor.getByTestId('collector-search')).toHaveValue(profile.display_name);
			await expect(visitor.getByTestId('collectors-loading')).toBeHidden();
			await expect(collectionLink).toHaveCount(0);
		}
		expect((await anonymousRequest.get(`/api/v1/users/${profile.id}/collection`)).status()).toBe(
			404
		);
		await visitor.goto(`/users/${profile.id}/collection`);
		await expect(visitor.getByTestId('private-collection')).toBeVisible();
	} finally {
		await visitorContext.close();
		await setVisibility(profile.profile_public, profile.collection_public);
	}
});

test('community statistics explain every ranking and are accessible', async ({ page }) => {
	await page.goto('/explore');
	await page.getByTestId('explore-navigation').getByRole('link', { name: 'Statistik' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Community-Statistik' })).toBeVisible();
	await expect(page.getByTestId('statistics-totals')).toBeVisible();
	await expect(page.getByTestId('statistics-date')).toContainText(/Stand: \d{2}\.\d{2}\.\d{4}/);
	for (const ranking of ['popular-series', 'wanted-issues', 'active-traders']) {
		await expect(page.getByTestId(`${ranking}-rule`)).toContainText('Gezählt werden');
	}
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
