import { confirmQuestion } from './collection-helpers';
import { expect, test } from './fixtures';
import { PNG } from './photo-helpers';

test.describe('Personal issue photos', () => {
	test('upload, quota, persistence, deletion and collection privacy work end to end', async ({
		page,
		anonymousRequest
	}) => {
		const collectionResponse = await page.request.get('/api/v1/me/collection?per_page=100');
		expect(collectionResponse.ok()).toBe(true);
		const collection = (await collectionResponse.json()) as {
			data: Array<{ id: number; issue_id: number; issue_number: number }>;
		};
		const entry = collection.data.find((candidate) => candidate.issue_number === 1);
		expect(entry).toBeDefined();
		const entryId = entry!.id;

		const existingResponse = await page.request.get(`/api/v1/me/collection/${entryId}/photos`);
		expect(existingResponse.ok()).toBe(true);
		for (const photo of (await existingResponse.json()) as Array<{ id: number }>) {
			await page.request.delete(`/api/v1/me/collection/${entryId}/photos/${photo.id}`);
		}
		const resetVisibility = await page.request.patch('/api/v1/me/profile/visibility', {
			data: { profile_public: false, collection_public: false }
		});
		expect(resetVisibility.ok()).toBe(true);
		// Other specs running in the same worker change the status of this entry and restore it
		// through the offline-first UI queue, which may not have reached the server yet. Photos are
		// only available for owned or duplicate copies, so the precondition is made explicit.
		const resetStatus = await page.request.patch(`/api/v1/me/collection/${entryId}`, {
			data: { status: 'owned' }
		});
		expect(resetStatus.ok()).toBe(true);

		await page.goto(`/issues/${entry!.issue_id}`);
		await expect(page.getByTestId('photo-uploader')).toBeVisible();
		await expect(page.getByTestId('photo-count')).toHaveText('0/4');
		const input = page.getByTestId('photo-file-input');
		await expect(input).not.toHaveAttribute('capture');
		// Only touch devices offer the camera.
		const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
		await expect(page.getByTestId('photo-camera-button')).toBeVisible({ visible: touch });

		for (let index = 1; index <= 4; index += 1) {
			await input.setInputFiles({
				name: `condition-${index}.png`,
				mimeType: 'image/png',
				buffer: PNG
			});
			await expect(page.getByTestId('photo-count')).toHaveText(`${index}/4`);
		}
		await expect(page.getByTestId('photo-dropzone')).toBeDisabled();
		await expect(page.getByText('Alle vier Plätze sind belegt')).toBeVisible();

		const fifth = await page.request.post(`/api/v1/me/collection/${entryId}/photos`, {
			multipart: {
				photo: { name: 'fifth.png', mimeType: 'image/png', buffer: PNG }
			}
		});
		expect(fifth.status()).toBe(409);

		await page.reload();
		await expect(page.getByTestId('photo-count')).toHaveText('4/4');
		const photosResponse = await page.request.get(`/api/v1/me/collection/${entryId}/photos`);
		const photos = (await photosResponse.json()) as Array<{ id: number; content_url: string }>;
		expect(photos).toHaveLength(4);
		const ownProfile = (await (await page.request.get('/api/v1/me/profile')).json()) as {
			collection_public: boolean;
		};
		expect(ownProfile.collection_public).toBe(false);
		expect((await anonymousRequest.get('/api/v1/me/profile')).status()).toBe(401);
		expect((await anonymousRequest.get('/media/user-photos/not-public.jpg')).status()).toBe(404);
		expect((await anonymousRequest.get(photos[0].content_url)).status()).toBe(404);

		const makePublic = await page.request.patch('/api/v1/me/profile/visibility', {
			data: { profile_public: false, collection_public: true }
		});
		expect(makePublic.ok()).toBe(true);
		const publicPhoto = await anonymousRequest.get(photos[0].content_url);
		expect(publicPhoto.ok()).toBe(true);
		expect(publicPhoto.headers()['content-type']).toBe('image/jpeg');

		const makePrivate = await page.request.patch('/api/v1/me/profile/visibility', {
			data: { profile_public: false, collection_public: false }
		});
		expect(makePrivate.ok()).toBe(true);
		expect((await anonymousRequest.get(photos[0].content_url)).status()).toBe(404);

		await page.getByTestId(`delete-photo-${photos[0].id}`).click();
		await confirmQuestion(page, 'Foto löschen?');
		await expect(page.getByTestId('photo-count')).toHaveText('3/4');
		await expect(page.getByTestId('photo-dropzone')).toBeEnabled();

		const remaining = (await (
			await page.request.get(`/api/v1/me/collection/${entryId}/photos`)
		).json()) as Array<{ id: number }>;
		for (const photo of remaining) {
			const response = await page.request.delete(
				`/api/v1/me/collection/${entryId}/photos/${photo.id}`
			);
			expect(response.status()).toBe(204);
		}
	});

	test('a photo beyond the limits is shrunk in the browser', async ({ page }) => {
		const collection = (await (
			await page.request.get('/api/v1/me/collection?per_page=100')
		).json()) as { data: Array<{ id: number; issue_id: number; issue_number: number }> };
		const entry = collection.data.find((candidate) => candidate.issue_number === 1)!;
		const photosPath = `/api/v1/me/collection/${entry.id}/photos`;
		const reset = await page.request.patch(`/api/v1/me/collection/${entry.id}`, {
			data: { status: 'owned' }
		});
		expect(reset.ok()).toBe(true);
		await page.goto(`/issues/${entry.issue_id}`);
		await expect(page.getByTestId('photo-count')).toHaveText('0/4');

		try {
			// The browser creates the file itself, because handing over megabytes takes long.
			const size = await page.getByTestId('photo-file-input').evaluate(async (element) => {
				const tile = document.createElement('canvas');
				tile.width = tile.height = 500;
				const noise = tile.getContext('2d')!.createImageData(500, 500);
				for (let index = 0; index < noise.data.length; index++) {
					noise.data[index] = index % 4 === 3 ? 255 : Math.random() * 256;
				}
				tile.getContext('2d')!.putImageData(noise, 0, 0);
				const canvas = document.createElement('canvas');
				canvas.width = 5000;
				canvas.height = 4000;
				const context = canvas.getContext('2d')!;
				context.fillStyle = context.createPattern(tile, 'repeat')!;
				context.fillRect(0, 0, 5000, 4000);
				const blob = await new Promise<Blob>((resolve) =>
					canvas.toBlob((result) => resolve(result!), 'image/jpeg', 0.8)
				);
				const files = new DataTransfer();
				files.items.add(new File([blob], 'gross.jpg', { type: 'image/jpeg' }));
				const input = element as HTMLInputElement;
				input.files = files.files;
				input.dispatchEvent(new Event('change', { bubbles: true }));
				return blob.size;
			});
			expect(size).toBeGreaterThan(5 * 1024 * 1024);

			await expect(page.getByTestId('photo-message')).toHaveText('„gross.jpg“ wurde hochgeladen.', {
				timeout: 20_000
			});
			await expect(page.getByTestId('photo-count')).toHaveText('1/4');
			const stored = await (await page.request.get(photosPath)).json();
			expect(stored).toEqual([expect.objectContaining({ width: 2048, height: 1638 })]);
		} finally {
			for (const { id } of (await (await page.request.get(photosPath)).json()) as Array<{
				id: number;
			}>) {
				await page.request.delete(`${photosPath}/${id}`);
			}
		}
	});
});
