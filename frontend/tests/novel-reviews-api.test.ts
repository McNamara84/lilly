import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createNovelComment,
	deleteNovelComment,
	fetchNovelComments,
	fetchNovelRating,
	moderateNovelComment,
	rateNovel,
	updateNovelComment,
	withdrawNovelRating
} from '../src/lib/api/novel-reviews';
import {
	MAX_COMMENT_LENGTH,
	commentProblem,
	countCommentCharacters
} from '../src/lib/community/comments';
import { seriesStatusLabel } from '../src/lib/collection/series-status';
import { commentPage, novelComment, novelRating } from './fixtures/reviews';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function jsonResponse(data: unknown, status = 200) {
	return { ok: status < 300, status, json: () => Promise.resolve(data) };
}

function sentRequest() {
	const [url, init] = mockFetch.mock.lastCall as [string, RequestInit];
	return [init.method, url, init.body === undefined ? undefined : JSON.parse(String(init.body))];
}

describe('novel review API', () => {
	beforeEach(() => vi.clearAllMocks());

	it('reads, saves and withdraws a rating', async () => {
		const rating = novelRating({ count: 1, average: 4, my_score: 4 });
		mockFetch.mockResolvedValue(jsonResponse(rating));

		await expect(fetchNovelRating(42, false)).resolves.toEqual(rating);
		expect(sentRequest()).toEqual(['GET', '/api/v1/novels/42/rating', undefined]);
		await expect(rateNovel(42, 4)).resolves.toEqual(rating);
		expect(sentRequest()).toEqual(['PUT', '/api/v1/me/novel-ratings/42', { score: 4 }]);
		await expect(withdrawNovelRating(42)).resolves.toEqual(rating);
		expect(sentRequest()).toEqual(['DELETE', '/api/v1/me/novel-ratings/42', undefined]);
	});

	it('reads, creates and changes comments', async () => {
		mockFetch.mockResolvedValueOnce(jsonResponse(commentPage([novelComment()])));
		await expect(fetchNovelComments(42, 2, 20, false)).resolves.toEqual(
			commentPage([novelComment()])
		);
		expect(sentRequest()).toEqual([
			'GET',
			'/api/v1/novels/42/comments?page=2&per_page=20',
			undefined
		]);

		mockFetch.mockResolvedValue(jsonResponse(novelComment(), 201));
		await expect(createNovelComment(42, 'Text', 'key')).resolves.toEqual(novelComment());
		expect(sentRequest()).toEqual([
			'POST',
			'/api/v1/novels/42/comments',
			{ client_comment_id: 'key', content: 'Text' }
		]);
		await updateNovelComment(9, 'Neu');
		expect(sentRequest()).toEqual(['PUT', '/api/v1/me/novel-comments/9', { content: 'Neu' }]);
	});

	it('uses separate operations for own and moderated comments', async () => {
		mockFetch.mockResolvedValue({ ok: true, status: 204 });
		await deleteNovelComment(9);
		expect(sentRequest()).toEqual(['DELETE', '/api/v1/me/novel-comments/9', undefined]);
		await moderateNovelComment(9);
		expect(sentRequest()).toEqual(['DELETE', '/api/v1/admin/novel-comments/9', undefined]);
	});

	it('reports server messages and falls back for unreadable answers', async () => {
		mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'Novel 42 not found' }, 404));
		await expect(fetchNovelRating(42, false)).rejects.toThrow('Novel 42 not found');
		mockFetch.mockResolvedValueOnce({
			ok: false,
			status: 502,
			json: () => Promise.reject(new SyntaxError('no JSON'))
		});
		await expect(deleteNovelComment(9)).rejects.toThrow('Ein Fehler ist aufgetreten.');
	});
});

describe('comment rules', () => {
	it('counts Unicode characters without surrounding white space', () => {
		expect(countCommentCharacters('  📚ä \n')).toBe(2);
	});

	it.each([
		['  \n', 'Bitte gib einen Text ein.'],
		['📚'.repeat(MAX_COMMENT_LENGTH), null],
		['x'.repeat(MAX_COMMENT_LENGTH + 1), 'Ein Kommentar darf höchstens 2.000 Zeichen lang sein.']
	])('checks the length of an entered text', (content, problem) => {
		expect(commentProblem(content)).toBe(problem);
	});
});

it.each([
	['running', 'Laufend'],
	['completed', 'Abgeschlossen'],
	['cancelled', 'Eingestellt'],
	['paused', undefined]
])('names the series status %s', (status, label) => {
	expect(seriesStatusLabel(status)).toBe(label);
});
