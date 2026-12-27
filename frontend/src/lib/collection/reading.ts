import type { NovelReadingStatus } from '#lib/api/reading.js';
import type { Novel } from '#lib/api/series.js';

/** Applies a saved reading status to the loaded set; an unavailable set stays unavailable. */
export function applyReadingStatus(
	readNovelIds: ReadonlySet<number> | null,
	saved: NovelReadingStatus
): ReadonlySet<number> | null {
	if (!readNovelIds) return null;
	const next = new Set(readNovelIds);
	if (saved.status === 'read') next.add(saved.novel_id);
	else next.delete(saved.novel_id);
	return next;
}

/** An issue counts as read once all of its novels are read, in whatever edition. */
export function isIssueRead(
	issue: { novels?: Novel[] },
	readNovelIds: ReadonlySet<number> | null
): boolean {
	return (
		readNovelIds !== null &&
		issue.novels !== undefined &&
		issue.novels.length > 0 &&
		issue.novels.every((novel) => readNovelIds.has(novel.id))
	);
}
