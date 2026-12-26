/** Longest comment in Unicode characters after trimming; the backend enforces the same limit. */
export const MAX_COMMENT_LENGTH = 2_000;

export function countCommentCharacters(content: string): number {
	return Array.from(content.trim()).length;
}

/** Problem with an entered comment, or null if it can be sent. */
export function commentProblem(content: string): string | null {
	const length = countCommentCharacters(content);
	if (length === 0) return 'Bitte gib einen Text ein.';
	if (length > MAX_COMMENT_LENGTH) {
		return `Ein Kommentar darf höchstens ${MAX_COMMENT_LENGTH.toLocaleString('de-DE')} Zeichen lang sein.`;
	}
	return null;
}
