import type { IssueReadingStatus } from '#lib/api/reading.js';

/** Applies a saved reading status to the loaded set; an unavailable set stays unavailable. */
export function applyReadingStatus(
	readIssueIds: ReadonlySet<number> | null,
	saved: IssueReadingStatus
): ReadonlySet<number> | null {
	if (!readIssueIds) return null;
	const next = new Set(readIssueIds);
	if (saved.status === 'read') next.add(saved.issue_id);
	else next.delete(saved.issue_id);
	return next;
}
