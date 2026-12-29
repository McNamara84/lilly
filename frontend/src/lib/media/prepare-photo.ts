import type { PhotoPolicy } from '#lib/api/media.js';

const JPEG_QUALITY = 0.9;

/**
 * Shrinks a photo that has more pixels or bytes than the server keeps. Returns the file itself if it
 * already fits or if the browser cannot read it.
 */
export async function preparePhoto(file: File, policy: PhotoPolicy): Promise<File> {
	if (!policy.allowed_media_types.includes(file.type)) return file;
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		return file;
	}
	try {
		const scale = Math.min(1, policy.max_edge / Math.max(bitmap.width, bitmap.height));
		if (scale === 1 && file.size <= policy.max_upload_bytes) return file;
		const jpeg = await drawAsJpeg(
			bitmap,
			Math.max(1, Math.round(bitmap.width * scale)),
			Math.max(1, Math.round(bitmap.height * scale))
		);
		if (!jpeg) return file;
		return new File([jpeg], file.name.replace(/(\.[^.]*)?$/, '.jpg'), { type: jpeg.type });
	} finally {
		bitmap.close();
	}
}

async function drawAsJpeg(
	bitmap: ImageBitmap,
	width: number,
	height: number
): Promise<Blob | null> {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) return null;
	// JPEG has no transparency, transparent areas would turn black.
	context.fillStyle = '#fff';
	context.fillRect(0, 0, width, height);
	context.imageSmoothingQuality = 'high';
	context.drawImage(bitmap, 0, 0, width, height);
	return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
}
