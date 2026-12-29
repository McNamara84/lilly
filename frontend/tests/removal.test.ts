import { describe, expect, it } from 'vitest';
import { entryName, losesPhotos, photoLoss, removalLoss } from '#lib/collection/removal.js';
import { entry } from './fixtures/offline';

describe('what a removal costs', () => {
	it.each([
		['Schöner Zustand', 2, 'Damit gehen die Notiz und 2 Fotos verloren.'],
		['Schöner Zustand', 1, 'Damit gehen die Notiz und 1 Foto verloren.'],
		['Schöner Zustand', 0, 'Damit geht die Notiz verloren.'],
		['Schöner Zustand', null, 'Damit gehen die Notiz und eigene Fotos, falls vorhanden, verloren.'],
		[null, 1, 'Damit geht 1 Foto verloren.'],
		[null, 2, 'Damit gehen 2 Fotos verloren.'],
		[null, null, 'Damit gehen eigene Fotos, falls vorhanden, verloren.'],
		['', 0, 'Der Eintrag hat keine Notiz und keine Fotos.']
	])('note %j and %s photos: %s', (notes, photos, text) => {
		expect(removalLoss(notes, photos)).toBe(text);
	});

	it.each([
		[1, '1 Foto wird gelöscht.'],
		[2, '2 Fotos werden gelöscht.'],
		[null, 'Eigene Fotos werden gelöscht, falls vorhanden.']
	])('%s photos: %s', (photos, text) => {
		expect(photoLoss(photos)).toBe(text);
	});

	it('names the entry so that copies are not confused', () => {
		const copy = { ...entry, series_name: 'Maddrax', issue_number: 42, copy_number: 2 };
		expect(entryName(copy)).toBe('Maddrax #42, Exemplar 2,');
		// Wanted issues have no copy.
		expect(entryName({ ...copy, copy_number: null })).toBe('Maddrax #42');
	});

	it.each([
		['an owned copy with photos becomes wanted', 7, 'owned', 'wanted', 2, true],
		['the number of photos is unknown', 7, 'duplicate', 'wanted', null, true],
		['there are no photos', 7, 'owned', 'wanted', 0, false],
		['the copy stays', 7, 'owned', 'duplicate', 2, false],
		['it was wanted before', 7, 'wanted', 'wanted', null, false],
		// Photos need an entry on the server.
		['the entry waits for its first transfer', -1, 'owned', 'wanted', null, false]
	] as const)('photos when %s', (_name, id, saved, next, photos, lost) => {
		expect(losesPhotos({ ...entry, id, status: saved }, next, photos)).toBe(lost);
	});
});
