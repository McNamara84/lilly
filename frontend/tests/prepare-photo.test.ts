import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PHOTO_POLICY } from '#lib/api/media.js';
import { preparePhoto } from '#lib/media/prepare-photo.js';
import { photoFile, stubImageDecoder } from './fixtures/image';

describe('preparePhoto', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each([
		['shrinks a photo', 'IMG_1.jpg', 'image/jpeg', [4080, 3072], 7, 'IMG_1.jpg', [2048, 1542]],
		['turns a scan into JPEG', 'scan.png', 'image/png', [3000, 6000], 2, 'scan.jpg', [1024, 2048]],
		['only compresses', 'a.b.jpeg', 'image/jpeg', [1600, 1200], 6, 'a.b.jpg', [1600, 1200]]
	])('%s', async (_name, name, type, [width, height], size, expectedName, expectedSize) => {
		const { bitmap, decode, context, encode } = stubImageDecoder(width, height);
		const file = photoFile(name, type, size);

		const prepared = await preparePhoto(file, DEFAULT_PHOTO_POLICY);

		expect(prepared).not.toBe(file);
		expect([prepared.name, prepared.type]).toEqual([expectedName, 'image/jpeg']);
		expect(decode).toHaveBeenCalledExactlyOnceWith(file, { imageOrientation: 'from-image' });
		expect(encode).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'image/jpeg', 0.9);
		const canvas = encode.mock.contexts[0] as HTMLCanvasElement;
		expect([canvas.width, canvas.height]).toEqual(expectedSize);
		// Transparent areas would turn black.
		expect(context.fillStyle).toBe('#fff');
		expect(context.fillRect).toHaveBeenCalledWith(0, 0, ...expectedSize);
		expect(context.imageSmoothingQuality).toBe('high');
		expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, ...expectedSize);
		expect(bitmap.close).toHaveBeenCalledOnce();
	});

	it('keeps a photo that fits', async () => {
		const { bitmap, encode } = stubImageDecoder(1600, 1200);
		const file = photoFile('klein.jpg', 'image/jpeg', 1);

		expect(await preparePhoto(file, DEFAULT_PHOTO_POLICY)).toBe(file);
		expect(encode).not.toHaveBeenCalled();
		expect(bitmap.close).toHaveBeenCalledOnce();
	});

	it('leaves other formats to the existing messages', async () => {
		const { decode } = stubImageDecoder(4080, 3072);
		const file = photoFile('IMG_1.heic', 'image/heic', 7);

		expect(await preparePhoto(file, DEFAULT_PHOTO_POLICY)).toBe(file);
		expect(decode).not.toHaveBeenCalled();
	});

	it('keeps a file that the browser cannot read', async () => {
		stubImageDecoder(4080, 3072).decode.mockRejectedValue(
			new DOMException('', 'InvalidStateError')
		);
		const file = photoFile('kaputt.jpg', 'image/jpeg', 7);

		expect(await preparePhoto(file, DEFAULT_PHOTO_POLICY)).toBe(file);
	});

	it.each([
		['draw', () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)],
		[
			'write',
			() => vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null))
		]
	])('keeps a file that the browser cannot %s', async (_name, fail) => {
		const { bitmap } = stubImageDecoder(4080, 3072);
		fail();
		const file = photoFile('gross.jpg', 'image/jpeg', 7);

		expect(await preparePhoto(file, DEFAULT_PHOTO_POLICY)).toBe(file);
		expect(bitmap.close).toHaveBeenCalledOnce();
	});
});
