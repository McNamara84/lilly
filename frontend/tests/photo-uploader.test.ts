import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/errors/index.js';

import PhotoUploader from '#lib/components/media/PhotoUploader.svelte';
import { pressEscape } from './fixtures/dialog';
import { photoFile, stubImageDecoder } from './fixtures/image';
import { settle } from './fixtures/reading';

const mocks = vi.hoisted(() => ({
	fetchPhotoPolicy: vi.fn(),
	fetchCollectionPhotos: vi.fn(),
	uploadCollectionPhoto: vi.fn(),
	deleteCollectionPhoto: vi.fn()
}));

const objectUrlMocks = vi.hoisted(() => ({
	create: vi.fn(() => 'blob:photo-preview'),
	revoke: vi.fn()
}));

vi.mock('#lib/api/media.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/api/media.js')>();
	return {
		...original,
		fetchPhotoPolicy: mocks.fetchPhotoPolicy,
		fetchCollectionPhotos: mocks.fetchCollectionPhotos,
		uploadCollectionPhoto: mocks.uploadCollectionPhoto,
		deleteCollectionPhoto: mocks.deleteCollectionPhoto
	};
});

const policy = {
	allowed_media_types: ['image/jpeg', 'image/png', 'image/webp'],
	max_upload_bytes: 5 * 1024 * 1024,
	max_photos: 4,
	max_edge: 2048
};

const photos = Array.from({ length: 4 }, (_, index) => ({
	id: index + 1,
	content_url: `/api/v1/collection-photos/${index + 1}/content`,
	sort_order: index,
	media_type: 'image/jpeg',
	byte_size: 100,
	width: 20,
	height: 10,
	created_at: '2026-08-11T08:00:00'
}));

describe('PhotoUploader', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.defineProperties(URL, {
			createObjectURL: { configurable: true, value: objectUrlMocks.create },
			revokeObjectURL: { configurable: true, value: objectUrlMocks.revoke }
		});
		mocks.fetchPhotoPolicy.mockResolvedValue(policy);
		mocks.fetchCollectionPhotos.mockResolvedValue([]);
		mocks.uploadCollectionPhoto.mockImplementation(
			(_entryId: number, _file: File, onProgress: (value: number) => void) => {
				onProgress(60);
				return Promise.resolve(photos[0]);
			}
		);
		mocks.deleteCollectionPhoto.mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('loads policy and photos and opens the gallery', async () => {
		render(PhotoUploader, { props: { entryId: 17 } });
		const input = (await screen.findByTestId('photo-file-input')) as HTMLInputElement;

		expect(mocks.fetchPhotoPolicy).toHaveBeenCalledOnce();
		expect(mocks.fetchCollectionPhotos).toHaveBeenCalledWith(17, expect.any(AbortSignal));
		expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
		expect(input).not.toHaveAttribute('capture');
		expect(input).toHaveAttribute('multiple');
		expect(screen.getByTestId('photo-dropzone')).toHaveTextContent(
			/^Fotos auswählen JPEG, PNG oder WebP · große Fotos werden verkleinert · noch 4 Plätze$/
		);
	});

	it('offers the camera on touch devices', async () => {
		render(PhotoUploader, { props: { entryId: 17 } });
		const camera = await screen.findByTestId('photo-camera-input');
		const button = screen.getByTestId('photo-camera-button');

		expect(camera).toHaveAttribute('capture', 'environment');
		expect(camera).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
		expect(camera).not.toHaveAttribute('multiple');
		expect(button).toHaveTextContent('Foto aufnehmen');
		for (const element of [camera, button]) {
			expect(element.closest('.hidden')).toHaveClass('pointer-coarse:block');
		}

		const click = vi.spyOn(camera, 'click');
		await userEvent.click(button);
		expect(click).toHaveBeenCalledOnce();
		await userEvent.upload(camera, photoFile('IMG_1.jpg', 'image/jpeg', 1));
		expect(await screen.findByRole('status')).toHaveTextContent('„IMG_1.jpg“ wurde hochgeladen.');
	});

	it('shrinks a large photo first and ignores further selections until then', async () => {
		const { decode, bitmap } = stubImageDecoder(4080, 3072);
		const decoding = Promise.withResolvers<typeof bitmap>();
		decode.mockReturnValueOnce(decoding.promise);
		render(PhotoUploader, { props: { entryId: 17 } });
		await userEvent.upload(
			await screen.findByTestId('photo-file-input'),
			photoFile('IMG_1.jpg', 'image/jpeg', 7)
		);

		const dropzone = screen.getByTestId('photo-dropzone');
		expect(dropzone).toHaveTextContent('IMG_1.jpg wird vorbereitet …');
		expect(dropzone).toBeDisabled();
		expect(screen.getByTestId('photo-file-input')).toBeDisabled();
		expect(screen.getByTestId('photo-camera-input')).toBeDisabled();
		expect(screen.getByTestId('photo-camera-button')).toBeDisabled();
		await fireEvent.drop(dropzone, {
			dataTransfer: { files: [photoFile('IMG_2.jpg', 'image/jpeg', 1)] }
		});
		expect(decode).toHaveBeenCalledOnce();

		decoding.resolve(bitmap);
		expect(await screen.findByRole('status')).toHaveTextContent('„IMG_1.jpg“ wurde hochgeladen.');
		expect(mocks.uploadCollectionPhoto).toHaveBeenCalledOnce();
		const [, uploaded] = mocks.uploadCollectionPhoto.mock.lastCall!;
		expect(uploaded.size).toBeLessThan(policy.max_upload_bytes);
		expect(objectUrlMocks.create).toHaveBeenCalledWith(uploaded);
	});

	it('uploads nothing if the entry changes while a photo is prepared', async () => {
		const { decode, bitmap } = stubImageDecoder(4080, 3072);
		const decoding = Promise.withResolvers<typeof bitmap>();
		decode.mockReturnValueOnce(decoding.promise);
		const view = render(PhotoUploader, { props: { entryId: 17 } });
		await userEvent.upload(await screen.findByTestId('photo-file-input'), [
			photoFile('IMG_1.jpg', 'image/jpeg', 7),
			photoFile('IMG_2.jpg', 'image/jpeg', 7)
		]);

		await view.rerender({ entryId: 18 });
		decoding.resolve(bitmap);
		await settle();
		expect(mocks.uploadCollectionPhoto).not.toHaveBeenCalled();
		expect(decode).toHaveBeenCalledOnce();
		expect(screen.getByTestId('photo-dropzone')).toBeEnabled();
		expect(screen.queryByTestId('photo-message')).not.toBeInTheDocument();
	});

	describe('several photos at once', () => {
		const names = (count: number) =>
			Array.from({ length: count }, (_, index) =>
				photoFile(`IMG_${index + 1}.jpg`, 'image/jpeg', 1)
			);

		beforeEach(() => {
			let id = 10;
			mocks.uploadCollectionPhoto.mockImplementation(async () => ({ ...photos[0], id: id++ }));
		});

		it('sums them up in one message', async () => {
			render(PhotoUploader, { props: { entryId: 17 } });
			await userEvent.upload(await screen.findByTestId('photo-file-input'), names(3));
			expect(await screen.findByRole('status')).toHaveTextContent(/^3 Fotos wurden hochgeladen\.$/);
			expect(screen.getByTestId('photo-count')).toHaveTextContent('3/4');
			expect(screen.getByTestId('photo-dropzone')).toHaveTextContent('noch 1 Platz');
		});

		it.each([
			[
				2,
				5,
				/^2 Fotos wurden hochgeladen\. 3 Fotos wurden nicht übernommen, weil nur 2 Plätze frei waren\.$/
			],
			[
				3,
				2,
				/^1 Foto wurde hochgeladen\. 1 Foto wurde nicht übernommen, weil nur 1 Platz frei war\.$/
			]
		])('with %i photos stored tells what became of %i more', async (stored, count, text) => {
			mocks.fetchCollectionPhotos.mockResolvedValue(photos.slice(0, stored));
			render(PhotoUploader, { props: { entryId: 17 } });
			await userEvent.upload(await screen.findByTestId('photo-file-input'), names(count));
			expect(await screen.findByRole('alert')).toHaveTextContent(text);
			expect(mocks.uploadCollectionPhoto).toHaveBeenCalledTimes(4 - stored);
		});

		it('still names the error of one after the others were stored', async () => {
			mocks.uploadCollectionPhoto.mockImplementation(async (_entryId: number, file: File) => {
				if (file.name === 'IMG_2.jpg') throw new ApiError(400, { code: 'photo_unsupported' });
				return { ...photos[0], id: Number(file.name.at(4)) };
			});
			render(PhotoUploader, { props: { entryId: 17 } });
			await userEvent.upload(await screen.findByTestId('photo-file-input'), names(3));
			expect(await screen.findByRole('alert')).toHaveTextContent(
				/^2 Fotos wurden hochgeladen\. „IMG_2\.jpg“: Dieses Bild kann LILLY nicht lesen\. Bitte wähle ein unbeschädigtes JPEG-, PNG- oder WebP-Bild\.$/
			);
			expect(screen.getByTestId('photo-count')).toHaveTextContent('2/4');
		});
	});

	it('uploads a valid file and adds the returned preview', async () => {
		render(PhotoUploader, { props: { entryId: 17 } });
		const input = (await screen.findByTestId('photo-file-input')) as HTMLInputElement;
		const file = new File(['valid'], 'condition.png', { type: 'image/png' });

		await userEvent.upload(input, file);
		await waitFor(() => expect(mocks.uploadCollectionPhoto).toHaveBeenCalledOnce());
		expect(mocks.uploadCollectionPhoto).toHaveBeenCalledWith(
			17,
			file,
			expect.any(Function),
			expect.any(AbortSignal)
		);
		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1/4'));
		expect(screen.getByAltText('Eigenes Foto 1 des Sammlungsexemplars')).toHaveAttribute(
			'src',
			photos[0].content_url
		);
		expect(screen.getByRole('status')).toHaveTextContent('wurde hochgeladen');
		expect(objectUrlMocks.create).toHaveBeenCalledWith(file);
		expect(objectUrlMocks.revoke).toHaveBeenCalledWith('blob:photo-preview');
	});

	it('aborts an active upload and releases its preview when unmounted', async () => {
		mocks.uploadCollectionPhoto.mockImplementation(
			(_entryId: number, _file: File, _progress: (value: number) => void, signal?: AbortSignal) =>
				new Promise((_resolve, reject) => {
					signal?.addEventListener('abort', () =>
						reject(new DOMException('Foto-Upload abgebrochen', 'AbortError'))
					);
				})
		);
		const view = render(PhotoUploader, { props: { entryId: 17 } });
		await userEvent.upload(
			await screen.findByTestId('photo-file-input'),
			new File(['valid'], 'condition.png', { type: 'image/png' })
		);
		await screen.findByTestId('pending-photo-preview');

		view.unmount();

		await waitFor(() => expect(objectUrlMocks.revoke).toHaveBeenCalledWith('blob:photo-preview'));
	});

	it('shows a local preview and progress while an upload is pending', async () => {
		let finishUpload: ((photo: (typeof photos)[number]) => void) | undefined;
		mocks.uploadCollectionPhoto.mockImplementation(
			(_entryId: number, _file: File, onProgress: (value: number) => void) => {
				onProgress(35);
				return new Promise((resolve) => {
					finishUpload = resolve;
				});
			}
		);
		render(PhotoUploader, { props: { entryId: 17 } });
		const file = new File(['valid'], 'condition.png', { type: 'image/png' });

		await userEvent.upload(await screen.findByTestId('photo-file-input'), file);
		const preview = await screen.findByTestId('pending-photo-preview');
		expect(screen.getByAltText('Lokale Vorschau von condition.png')).toHaveAttribute(
			'src',
			'blob:photo-preview'
		);
		expect(preview).toHaveTextContent('Upload 35%');
		expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '35');

		finishUpload?.(photos[0]);
		await waitFor(() =>
			expect(screen.queryByTestId('pending-photo-preview')).not.toBeInTheDocument()
		);
		expect(objectUrlMocks.revoke).toHaveBeenCalledWith('blob:photo-preview');
	});

	it('aborts an upload and discards its state when the entry changes', async () => {
		let uploadSignal: AbortSignal | undefined;
		mocks.uploadCollectionPhoto.mockImplementation(
			(_entryId: number, _file: File, _progress: (value: number) => void, signal?: AbortSignal) =>
				new Promise((_resolve, reject) => {
					uploadSignal = signal;
					signal?.addEventListener('abort', () =>
						reject(new DOMException('Foto-Upload abgebrochen', 'AbortError'))
					);
				})
		);
		const view = render(PhotoUploader, { props: { entryId: 17 } });
		await userEvent.upload(
			await screen.findByTestId('photo-file-input'),
			new File(['valid'], 'condition.png', { type: 'image/png' })
		);
		await screen.findByTestId('pending-photo-preview');

		await view.rerender({ entryId: 18 });

		expect(uploadSignal?.aborted).toBe(true);
		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('0/4'));
		expect(screen.queryByTestId('pending-photo-preview')).not.toBeInTheDocument();
		expect(objectUrlMocks.revoke).toHaveBeenCalledWith('blob:photo-preview');
	});

	it('rejects unsupported and oversized files before upload', async () => {
		render(PhotoUploader, { props: { entryId: 17 } });
		const input = (await screen.findByTestId('photo-file-input')) as HTMLInputElement;

		await userEvent.upload(input, new File(['svg'], 'unsafe.svg', { type: 'image/svg+xml' }), {
			applyAccept: false
		});
		expect(await screen.findByRole('alert')).toHaveTextContent('kein unterstütztes');
		const oversized = new File([new Uint8Array(policy.max_upload_bytes + 1)], 'huge.png', {
			type: 'image/png'
		});
		await userEvent.upload(input, oversized);
		expect(await screen.findByRole('alert')).toHaveTextContent('größer als 5 MiB');
		expect(mocks.uploadCollectionPhoto).not.toHaveBeenCalled();
	});

	it('enforces four slots and frees a slot after confirmed deletion', async () => {
		mocks.fetchCollectionPhotos.mockResolvedValue(photos);
		render(PhotoUploader, { props: { entryId: 17 } });

		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('4/4'));
		expect(screen.getByTestId('photo-dropzone')).toBeDisabled();
		expect(screen.getByText('Alle vier Plätze sind belegt')).toBeInTheDocument();

		await userEvent.click(screen.getByTestId('delete-photo-1'));
		expect(screen.getByRole('alertdialog', { name: 'Foto löschen?' })).toBeInTheDocument();
		await userEvent.click(screen.getByRole('button', { name: 'Foto löschen' }));
		expect(mocks.deleteCollectionPhoto).toHaveBeenCalledWith(17, 1, expect.any(AbortSignal));
		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('3/4'));
		expect(screen.getByTestId('photo-dropzone')).not.toBeDisabled();
		expect(screen.getByRole('status')).toHaveTextContent('Foto wurde gelöscht.');
		// The button that opened the question is gone.
		await waitFor(() => expect(screen.getByTestId('photo-dropzone')).toHaveFocus());
	});

	it('reports the number of photos, or null while it is unknown', async () => {
		const loading = Promise.withResolvers<unknown>();
		mocks.fetchCollectionPhotos.mockReturnValueOnce(loading.promise);
		mocks.uploadCollectionPhoto.mockResolvedValue({ ...photos[1], id: 20 });
		const onphotoschange = vi.fn();
		const view = render(PhotoUploader, { props: { entryId: 17, onphotoschange } });
		await settle();
		expect(onphotoschange).toHaveBeenCalledExactlyOnceWith(null);

		loading.resolve([photos[0]]);
		await waitFor(() => expect(onphotoschange).toHaveBeenLastCalledWith(1));
		await userEvent.upload(
			screen.getByTestId('photo-file-input'),
			new File(['photo'], 'heft.png', { type: 'image/png' })
		);
		await waitFor(() => expect(onphotoschange).toHaveBeenLastCalledWith(2));
		await userEvent.click(screen.getByTestId('delete-photo-1'));
		await userEvent.click(screen.getByRole('button', { name: 'Foto löschen' }));
		await waitFor(() => expect(onphotoschange).toHaveBeenLastCalledWith(1));

		mocks.fetchCollectionPhotos.mockRejectedValueOnce(new Error('Unavailable'));
		await view.rerender({ entryId: 18 });
		await screen.findByText(/^Die Fotos konnten nicht geladen werden\./);
		expect(onphotoschange).toHaveBeenLastCalledWith(null);
	});

	it('aborts an in-flight deletion when the entry changes', async () => {
		let deleteSignal: AbortSignal | undefined;
		mocks.fetchCollectionPhotos.mockResolvedValueOnce([photos[0]]).mockResolvedValueOnce([]);
		mocks.deleteCollectionPhoto.mockImplementation(
			(_entryId: number, _photoId: number, signal?: AbortSignal) =>
				new Promise((_resolve, reject) => {
					deleteSignal = signal;
					signal?.addEventListener('abort', () => reject(signal.reason));
				})
		);
		const view = render(PhotoUploader, { props: { entryId: 17 } });
		await userEvent.click(await screen.findByTestId('delete-photo-1'));
		await userEvent.click(screen.getByRole('button', { name: 'Foto löschen' }));

		await view.rerender({ entryId: 18 });

		expect(deleteSignal?.aborted).toBe(true);
		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('0/4'));
		expect(screen.queryByTestId('delete-photo-1')).not.toBeInTheDocument();
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
	});

	it('supports drag and drop and reports backend failures without losing existing photos', async () => {
		mocks.fetchCollectionPhotos.mockResolvedValue([photos[0]]);
		mocks.uploadCollectionPhoto.mockRejectedValue(new ApiError(400, { code: 'photo_unsupported' }));
		render(PhotoUploader, { props: { entryId: 17 } });
		const dropzone = await screen.findByTestId('photo-dropzone');
		const file = new File(['invalid'], 'fake.png', { type: 'image/png' });

		await fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Dieses Bild kann LILLY nicht lesen.'
		);
		expect(screen.getByTestId('photo-count')).toHaveTextContent('1/4');
		expect(screen.getByAltText('Eigenes Foto 1 des Sammlungsexemplars')).toBeInTheDocument();
	});

	it('opens the file picker and accepts drag-over only while slots are available', async () => {
		render(PhotoUploader, { props: { entryId: 17 } });
		const input = (await screen.findByTestId('photo-file-input')) as HTMLInputElement;
		const click = vi.spyOn(input, 'click');
		const dropzone = screen.getByTestId('photo-dropzone');

		await userEvent.click(dropzone);
		expect(click).toHaveBeenCalledOnce();
		const dragOver = new Event('dragover', { bubbles: true, cancelable: true });
		dropzone.dispatchEvent(dragOver);
		expect(dragOver.defaultPrevented).toBe(true);
	});

	it('falls back to the default policy and reports photo-list loading failures', async () => {
		mocks.fetchPhotoPolicy.mockRejectedValue(new Error('policy offline'));
		mocks.fetchCollectionPhotos.mockRejectedValue('untyped failure');
		render(PhotoUploader, { props: { entryId: 17 } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Die Fotos konnten nicht geladen werden.'
		);
		expect(mocks.fetchPhotoPolicy).toHaveBeenCalledOnce();
		expect(mocks.fetchCollectionPhotos).toHaveBeenCalledOnce();
	});

	it('clears entry-bound state before a changed entry finishes loading', async () => {
		mocks.fetchCollectionPhotos.mockResolvedValueOnce([photos[0]]);
		const view = render(PhotoUploader, { props: { entryId: 17 } });
		await screen.findByAltText('Eigenes Foto 1 des Sammlungsexemplars');

		mocks.fetchCollectionPhotos.mockRejectedValueOnce(new Error('new entry unavailable'));
		await view.rerender({ entryId: 18 });

		expect(screen.queryByAltText('Eigenes Foto 1 des Sammlungsexemplars')).not.toBeInTheDocument();
		expect(screen.getByTestId('photo-count')).toHaveTextContent('0/4');
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Die Fotos konnten nicht geladen werden.'
		);
		expect(mocks.fetchCollectionPhotos).toHaveBeenLastCalledWith(18, expect.any(AbortSignal));
	});

	it.each([
		['Escape', () => pressEscape(screen.getByTestId('photo-dialog'))],
		['its button', () => userEvent.click(screen.getByText('Schließen'))]
	])('enlarges a photo and returns to it with %s', async (_name, close) => {
		mocks.fetchCollectionPhotos.mockResolvedValue([photos[0]]);
		render(PhotoUploader, { props: { entryId: 17 } });
		const user = userEvent.setup();

		const trigger = await screen.findByRole('button', { name: 'Foto 1 vergrößern' });
		await user.click(trigger);
		const viewer = screen.getByRole<HTMLDialogElement>('dialog', { name: 'Fotoansicht' });
		expect(viewer.open).toBe(true);
		expect(screen.getByAltText('Vergrößertes eigenes Foto des Sammlungsexemplars')).toHaveAttribute(
			'src',
			photos[0].content_url
		);
		expect(screen.getByRole('button', { name: 'Vergrößerte Fotoansicht schließen' })).toHaveFocus();

		await close();
		await waitFor(() => expect(screen.queryByTestId('photo-dialog')).not.toBeInTheDocument());
		expect(trigger).toHaveFocus();
	});

	it('preserves a photo when deletion is cancelled or fails', async () => {
		mocks.fetchCollectionPhotos.mockResolvedValue([photos[0]]);
		mocks.deleteCollectionPhoto.mockRejectedValueOnce('untyped failure');
		render(PhotoUploader, { props: { entryId: 17 } });
		const deleteButton = await screen.findByTestId('delete-photo-1');

		await userEvent.click(deleteButton);
		await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
		expect(mocks.deleteCollectionPhoto).not.toHaveBeenCalled();
		await userEvent.click(deleteButton);
		await userEvent.click(screen.getByRole('button', { name: 'Foto löschen' }));
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Das Foto konnte nicht gelöscht werden.'
		);
		expect(screen.getByTestId('photo-count')).toHaveTextContent('1/4');
	});

	it('uploads only as many dropped files as there are free slots', async () => {
		mocks.fetchCollectionPhotos.mockResolvedValue(photos.slice(0, 3));
		mocks.uploadCollectionPhoto.mockResolvedValue({ ...photos[3], id: 40 });
		render(PhotoUploader, { props: { entryId: 17 } });
		const dropzone = await screen.findByTestId('photo-dropzone');
		const first = new File(['one'], 'one.png', { type: 'image/png' });
		const second = new File(['two'], 'two.png', { type: 'image/png' });

		await fireEvent.drop(dropzone, { dataTransfer: { files: [first, second] } });
		await waitFor(() => expect(mocks.uploadCollectionPhoto).toHaveBeenCalledOnce());
		expect(mocks.uploadCollectionPhoto).toHaveBeenCalledWith(
			17,
			first,
			expect.any(Function),
			expect.any(AbortSignal)
		);
		expect(screen.getByTestId('photo-count')).toHaveTextContent('4/4');
	});

	it('disables photo loading and uploads while offline', async () => {
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const { refreshConnectivity } = await import('#lib/offline/status.svelte.js');
		await refreshConnectivity();

		render(PhotoUploader, { props: { entryId: 17 } });

		expect(screen.getByTestId('photo-dropzone')).toBeDisabled();
		expect(screen.getByTestId('photo-dropzone')).toHaveTextContent(
			'Foto-Upload benötigt eine Internetverbindung'
		);
		expect(screen.getByRole('status')).toHaveTextContent(
			'Eigene Fotos sind offline nicht verfügbar.'
		);
		expect(mocks.fetchCollectionPhotos).not.toHaveBeenCalled();
		online.mockRestore();
	});
});
