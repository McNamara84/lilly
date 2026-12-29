import type { CollectionEntry, PersistedCollectionStatus } from '#lib/api/collection.js';
import { issueNumberLabel } from './editions.js';

function photoCount(photos: number): string {
	return photos === 1 ? '1 Foto' : `${photos} Fotos`;
}

/** Starts a sentence such as "Maddrax #42, Exemplar 1, wird entfernt". */
export function entryName(entry: CollectionEntry): string {
	const issue = `${entry.series_name} #${issueNumberLabel(entry)}`;
	return entry.copy_number === null ? issue : `${issue}, Exemplar ${entry.copy_number},`;
}

/** What is lost with an entry. `photos` is null while the number is unknown. */
export function removalLoss(notes: string | null, photos: number | null): string {
	const lost = [
		...(notes ? ['die Notiz'] : []),
		...(photos === null ? ['eigene Fotos, falls vorhanden,'] : []),
		...(photos ? [photoCount(photos)] : [])
	];
	if (lost.length === 0) return 'Der Eintrag hat keine Notiz und keine Fotos.';
	const several = lost.length > 1 || photos === null || photos > 1;
	return `Damit ${several ? 'gehen' : 'geht'} ${lost.join(' und ')} verloren.`;
}

/** Only copies have photos, so the server deletes them when an entry becomes wanted. */
export function losesPhotos(
	entry: CollectionEntry,
	status: PersistedCollectionStatus,
	photos: number | null
): boolean {
	return entry.id > 0 && entry.status !== 'wanted' && status === 'wanted' && photos !== 0;
}

export function photoLoss(photos: number | null): string {
	if (photos === null) return 'Eigene Fotos werden gelöscht, falls vorhanden.';
	return `${photoCount(photos)} ${photos === 1 ? 'wird' : 'werden'} gelöscht.`;
}
