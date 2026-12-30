import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

interface OwnProfile {
	id: number;
	email: string;
	display_name: string;
	avatar_url: string | null;
	location: string | null;
	profile_public: boolean;
	collection_public: boolean;
}

const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVQI12P0WefPwMDAxMDAwMDAAAAPkwFN/OEGTAAAAABJRU5ErkJggg==',
	'base64'
);

interface CollectionEntry {
	id: number;
	issue_id: number;
	copy_number: number | null;
	condition_grade: string | null;
	status: 'owned' | 'duplicate' | 'wanted';
	notes: string | null;
}

async function ownProfile(page: Page): Promise<OwnProfile> {
	const response = await page.request.get('/api/v1/me/profile');
	expect(response.ok()).toBe(true);
	return response.json();
}

async function setVisibility(page: Page, profilePublic: boolean, collectionPublic: boolean) {
	const response = await page.request.patch('/api/v1/me/profile/visibility', {
		data: {
			profile_public: profilePublic,
			collection_public: collectionPublic
		}
	});
	expect(response.ok()).toBe(true);
}

test.describe('Profile Visibility and Public Notes', () => {
	test('profile settings expose independent toggles and the note warning', async ({
		page,
		anonymousRequest
	}) => {
		const snapshot = await ownProfile(page);
		try {
			await setVisibility(page, false, false);
			await page.goto('/profile');

			await expect(page.getByTestId('profile-public-toggle')).not.toBeChecked();
			await expect(page.getByTestId('collection-public-toggle')).not.toBeChecked();
			await expect(
				page.getByText('Öffentliche Sammlungen zeigen auch deine persönlichen Heftnotizen.')
			).toBeVisible();

			await page.getByTestId('collection-public-toggle').check();
			await page.getByTestId('save-visibility').click();
			await expect(page.getByTestId('visibility-message')).toHaveText('Sichtbarkeit gespeichert.');

			const saved = await ownProfile(page);
			expect(saved.profile_public).toBe(false);
			expect(saved.collection_public).toBe(true);
			await expect(
				page.getByRole('link', { name: 'Öffentliche Sammlung ansehen' })
			).toHaveAttribute('href', `/users/${saved.id}/collection`);

			// The anonymous request fixture has no browser login cookies: this verifies
			// that a direct public-collection URL really is unauthenticated.
			expect((await anonymousRequest.get(`/api/v1/users/${saved.id}/profile`)).status()).toBe(404);
			expect((await anonymousRequest.get(`/api/v1/users/${saved.id}/collection`)).status()).toBe(
				200
			);
		} finally {
			await setVisibility(page, snapshot.profile_public, snapshot.collection_public);
		}
	});

	test('all four profile and collection visibility combinations follow the API matrix', async ({
		page,
		anonymousRequest
	}) => {
		const snapshot = await ownProfile(page);
		const combinations = [
			{ profile: false, collection: false },
			{ profile: true, collection: false },
			{ profile: false, collection: true },
			{ profile: true, collection: true }
		];

		try {
			for (const visibility of combinations) {
				await setVisibility(page, visibility.profile, visibility.collection);

				const profileResponse = await anonymousRequest.get(`/api/v1/users/${snapshot.id}/profile`);
				const collectionResponse = await anonymousRequest.get(
					`/api/v1/users/${snapshot.id}/collection?page=1&per_page=100`
				);
				const statsResponse = await anonymousRequest.get(
					`/api/v1/users/${snapshot.id}/collection/stats`
				);

				expect(profileResponse.status()).toBe(visibility.profile ? 200 : 404);
				expect(collectionResponse.status()).toBe(visibility.collection ? 200 : 404);
				expect(statsResponse.status()).toBe(
					visibility.profile && visibility.collection ? 200 : 404
				);

				if (visibility.profile) {
					const publicProfile = await profileResponse.json();
					expect(publicProfile).not.toHaveProperty('email');
					expect(publicProfile).not.toHaveProperty('role');
					expect(publicProfile).not.toHaveProperty('profile_public');
					expect(publicProfile).not.toHaveProperty('collection_public');
				}

				if (visibility.collection) {
					const publicCollection = (await collectionResponse.json()) as { data: unknown[] };
					for (const entry of publicCollection.data) {
						expect(entry).not.toHaveProperty('id');
						expect(entry).not.toHaveProperty('user_id');
						expect(entry).not.toHaveProperty('email');
						expect(entry).toHaveProperty('notes');
					}
				}
			}
		} finally {
			await setVisibility(page, snapshot.profile_public, snapshot.collection_public);
		}
	});

	test('profile identity, avatar privacy and physical statistics work end to end', async ({
		page,
		anonymousRequest
	}) => {
		const snapshot = await ownProfile(page);
		expect(snapshot.avatar_url).toBeNull();
		try {
			await setVisibility(page, false, true);
			await page.goto('/profile');
			await page.getByTestId('profile-display-name-input').fill('  E2E Sammlerin  ');
			await page.getByTestId('profile-location-input').fill('  Hamburg  ');
			await page.getByTestId('save-profile').click();
			await expect(page.getByTestId('profile-message')).toHaveText('Profildaten gespeichert.');

			await page.getByTestId('profile-avatar-input').setInputFiles({
				name: 'avatar.png',
				mimeType: 'image/png',
				buffer: PNG
			});
			await expect(page.getByAltText('Avatar von E2E Sammlerin')).toBeVisible();

			const saved = await ownProfile(page);
			expect(saved.display_name).toBe('E2E Sammlerin');
			expect(saved.location).toBe('Hamburg');
			expect(saved.avatar_url).toBe(`/api/v1/users/${saved.id}/avatar`);
			expect((await anonymousRequest.get(saved.avatar_url!)).status()).toBe(404);
			expect((await page.request.get(saved.avatar_url!)).status()).toBe(200);
			expect(
				(await anonymousRequest.get(`/api/v1/users/${saved.id}/collection/stats`)).status()
			).toBe(404);

			await setVisibility(page, true, true);
			const publicProfileResponse = await anonymousRequest.get(`/api/v1/users/${saved.id}/profile`);
			expect(publicProfileResponse.ok()).toBe(true);
			const publicProfile = await publicProfileResponse.json();
			expect(publicProfile).toMatchObject({
				display_name: 'E2E Sammlerin',
				location: 'Hamburg',
				avatar_url: `/api/v1/users/${saved.id}/avatar`
			});
			expect(publicProfile).not.toHaveProperty('avatar_path');
			const publicAvatar = await anonymousRequest.get(saved.avatar_url!);
			expect(publicAvatar.ok()).toBe(true);
			expect(publicAvatar.headers()['content-type']).toBe('image/jpeg');

			const statsResponse = await anonymousRequest.get(
				`/api/v1/users/${saved.id}/collection/stats`
			);
			expect(statsResponse.ok()).toBe(true);
			const stats = await statsResponse.json();
			expect(stats.total_physical_owned).toBeGreaterThanOrEqual(stats.total_owned);
			await page.goto(`/users/${saved.id}`);
			await expect(page.getByTestId('public-physical-total')).toContainText('physische');
			await expect(page.getByAltText('Avatar von E2E Sammlerin')).toBeVisible();
		} finally {
			await page.request.delete('/api/v1/me/profile/avatar');
			const restore = await page.request.patch('/api/v1/me/profile', {
				data: {
					display_name: snapshot.display_name,
					location: snapshot.location
				}
			});
			expect(restore.ok()).toBe(true);
			await setVisibility(page, snapshot.profile_public, snapshot.collection_public);
		}
	});

	test('unicode notes can be changed, published and removed by clearing them', async ({
		page,
		anonymousRequest
	}) => {
		const profileSnapshot = await ownProfile(page);
		const collectionResponse = await page.request.get('/api/v1/me/collection?per_page=100');
		expect(collectionResponse.ok()).toBe(true);
		const collection = (await collectionResponse.json()) as { data: CollectionEntry[] };
		expect(collection.data.length).toBeGreaterThan(0);
		const entry = collection.data[0];
		const note = 'Erste Zeile\nGrüße aus Köln 📚 <script>alert(1)</script>';

		try {
			await setVisibility(page, false, true);
			const updateResponse = await page.request.patch(`/api/v1/me/collection/${entry.id}`, {
				data: { notes: note }
			});
			expect(updateResponse.ok()).toBe(true);
			expect((await updateResponse.json()).notes).toBe(note);

			const publicResponse = await anonymousRequest.get(
				`/api/v1/users/${profileSnapshot.id}/collection?page=1&per_page=100`
			);
			expect(publicResponse.ok()).toBe(true);
			const publicCollection = (await publicResponse.json()) as {
				data: Array<{ issue_id: number; copy_number: number; notes: string | null }>;
			};
			const publicEntry = publicCollection.data.find(
				(item) => item.issue_id === entry.issue_id && item.copy_number === entry.copy_number
			);
			expect(publicEntry?.notes).toBe(note);

			await page.goto(`/users/${profileSnapshot.id}/collection`);
			const publicNote = page.getByTestId('collection-note').filter({ hasText: 'Grüße aus Köln' });
			await expect(publicNote).toBeVisible();
			await expect(publicNote).toContainText('<script>alert(1)</script>');
			await expect(publicNote.locator('script')).toHaveCount(0);

			const clearResponse = await page.request.patch(`/api/v1/me/collection/${entry.id}`, {
				data: { notes: '' }
			});
			expect(clearResponse.ok()).toBe(true);
			expect((await clearResponse.json()).notes).toBeNull();
		} finally {
			const restoreResponse = await page.request.patch(`/api/v1/me/collection/${entry.id}`, {
				data: { notes: entry.notes ?? '' }
			});
			expect(restoreResponse.ok()).toBe(true);
			await setVisibility(page, profileSnapshot.profile_public, profileSnapshot.collection_public);
		}
	});

	test('profile settings and public collection have no detectable accessibility violations', async ({
		page
	}) => {
		const snapshot = await ownProfile(page);
		try {
			await setVisibility(page, snapshot.profile_public, true);
			await page.goto('/profile');
			await expect(page.getByTestId('save-visibility')).toBeVisible();
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

			await page.goto(`/users/${snapshot.id}/collection`);
			await expect(page.getByRole('heading', { name: 'Öffentliche Sammlung' })).toBeVisible();
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		} finally {
			await setVisibility(page, snapshot.profile_public, snapshot.collection_public);
		}
	});
});
