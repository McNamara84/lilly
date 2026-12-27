import type {
	NovelComment,
	NovelRating,
	PaginatedNovelComments
} from '../../src/lib/api/novel-reviews';

export function novelRating(overrides: Partial<NovelRating> = {}): NovelRating {
	return { novel_id: 42, count: 0, average: null, my_score: null, ...overrides };
}

export function novelComment(overrides: Partial<NovelComment> = {}): NovelComment {
	return {
		id: 1,
		novel_id: 42,
		author: { id: 7, display_name: 'Mira Muster', avatar_url: null },
		is_mine: false,
		content: 'Spannend!',
		created_at: '2026-12-26T10:00:00',
		edited_at: null,
		...overrides
	};
}

export function commentPage(
	data: NovelComment[] = [],
	overrides: Partial<PaginatedNovelComments> = {}
): PaginatedNovelComments {
	return { data, page: 1, per_page: 20, total: data.length, ...overrides };
}
