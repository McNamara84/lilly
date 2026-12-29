import { vi } from 'vitest';

export const MIB = 1024 * 1024;

export function photoFile(name: string, type: string, mebibytes: number): File {
	return new File([new Uint8Array(mebibytes * MIB)], name, { type });
}

/** Stands in for the browser's image decoder and for canvas, which jsdom does not have. */
export function stubImageDecoder(width: number, height: number) {
	const bitmap = { width, height, close: vi.fn() };
	const decode = vi.fn(async (_file: Blob, _options?: ImageBitmapOptions) => bitmap);
	vi.stubGlobal('createImageBitmap', decode);
	const context = {
		fillStyle: '',
		imageSmoothingQuality: 'low',
		fillRect: vi.fn(),
		drawImage: vi.fn()
	};
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
		context as unknown as RenderingContext
	);
	const encode = vi
		.spyOn(HTMLCanvasElement.prototype, 'toBlob')
		.mockImplementation((done, type) => done(new Blob(['smaller'], { type })));
	return { bitmap, decode, context, encode };
}
