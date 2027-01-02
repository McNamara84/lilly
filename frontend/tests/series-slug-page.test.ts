import { fromStore, writable } from 'svelte/store';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import SeriesSlugPage from '../src/routes/series/[slug]/+page.svelte';
import { firstSkulls, secondDouble, secondSkulls, sinclair } from './fixtures/editions';
import { novelsOf, readingProgress, settle } from './fixtures/reading';

const address = (slug: string, query = '') => ({
	params: { slug },
	url: new URL(`http://localhost/series/${slug}${query}`)
});
const mockPage = writable(address('maddrax'));
const pageState = fromStore(mockPage);

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));

const mockAuth = vi.hoisted(() => ({ isAuthenticated: false }));

/** Opens the address like a link does. The page then reads it from its state. */
const mockGoto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto: mockGoto }));

vi.mock('$app/paths', () => ({ resolve: (path: string) => `/${path}` }));

vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mockAuth }));

const mockReading = vi.hoisted(() => ({
	fetchReadNovelIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

vi.mock('#lib/api/series.js', () => ({
	fetchSeries: vi.fn(),
	fetchSeriesIssues: vi.fn(),
	findIssuePage: vi.fn()
}));

import { fetchSeries, fetchSeriesIssues, findIssuePage } from '#lib/api/series.js';

const mockSeriesList = [
	{
		id: 1,
		name: 'Maddrax',
		slug: 'maddrax',
		publisher: 'Bastei',
		genre: 'Science-Fiction',
		frequency: 'biweekly',
		total_issues: 620,
		status: 'running',
		active: true,
		source_url: null
	}
];

const mockIssues = [
	{
		id: 1,
		series_id: 1,
		issue_number: 1,
		title: 'Der Gläserne Sarg',
		novels: novelsOf(1),
		authors: ['Timothy Stahl'],
		published_at: '2000-02-08',
		part_number: null,
		part_total: null,
		cycle: 'Erster Zyklus',
		cover_artists: ['Koveck'],
		keywords: [],
		notes: [],
		cover_url: null,
		cover_local_path: '/media/maddrax/001.jpg',
		source_wiki_url: null
	},
	{
		id: 2,
		series_id: 1,
		issue_number: 2,
		title: 'Die Flucht',
		novels: novelsOf(2),
		authors: [],
		published_at: null,
		part_number: null,
		part_total: null,
		cycle: null,
		cover_artists: [],
		keywords: [],
		notes: [],
		cover_url: null,
		cover_local_path: null,
		source_wiki_url: null
	}
];

describe('Series Slug Page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set(address('maddrax'));
		mockAuth.isAuthenticated = false;
		mockGoto.mockImplementation(async (href: string) => {
			const { pathname, search } = new URL(href, 'http://localhost');
			mockPage.set(address(pathname.split('/')[2], search));
		});
	});

	it('shows loading state initially', () => {
		vi.mocked(fetchSeries).mockReturnValue(new Promise(() => {}));
		render(SeriesSlugPage);

		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Serie...');
	});

	it('renders series header with name and metadata', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-header')).toBeInTheDocument();
		});

		expect(screen.getByText('Maddrax')).toBeInTheDocument();
		expect(screen.getByText(/Bastei/)).toBeInTheDocument();
		expect(screen.getByText(/Science-Fiction/)).toBeInTheDocument();
		expect(screen.getByText(/biweekly/)).toBeInTheDocument();
		expect(screen.getByText('620 Hefte')).toBeInTheDocument();
		expect(screen.getByTestId('series-status')).toHaveTextContent('Status: Laufend');
	});

	it.each([false, true])('omits unknown metadata with isAuthenticated=%s', async (signedIn) => {
		mockAuth.isAuthenticated = signedIn;
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set());
		mockReading.fetchReadingProgress.mockResolvedValue([]);
		vi.mocked(fetchSeries).mockResolvedValue([
			{
				...mockSeriesList[0],
				publisher: null,
				genre: null,
				frequency: null,
				total_issues: null,
				status: 'paused'
			}
		]);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({ data: [], page: 1, per_page: 50, total: 0 });
		render(SeriesSlugPage);

		const header = await screen.findByTestId('series-header');
		expect(screen.getByTestId('series-status')).toHaveTextContent('Status: unbekannt');
		for (const label of ['Verlag', 'Genre', 'Erscheinungsweise', 'Hefte', 'null']) {
			expect(header).not.toHaveTextContent(label);
		}
	});

	it('renders issue cards', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-grid')).toBeInTheDocument();
		});

		const cards = screen.getAllByTestId('issue-card');
		expect(cards).toHaveLength(2);
		expect(cards.map((card) => [card.tagName, card.getAttribute('href')])).toEqual([
			['A', '/issues/1'],
			['A', '/issues/2']
		]);
		expect(cards[0]).toHaveAccessibleName(/Nr. 1 Der Gläserne Sarg/);
		expect(
			within(screen.getByRole('navigation', { name: 'Entdecken' })).getByRole('link', {
				current: 'page'
			})
		).toHaveTextContent('Serien');
		expect(screen.getByText('Nr. 1')).toBeInTheDocument();
		expect(screen.getByText('Der Gläserne Sarg')).toBeInTheDocument();
	});

	it('shows cover image for issues with cover', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: [mockIssues[0]],
			page: 1,
			per_page: 50,
			total: 1
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-grid')).toBeInTheDocument();
		});

		const img = screen.getByAltText('Cover von Maddrax #1: Der Gläserne Sarg');
		expect(img).toHaveAttribute('src', '/media/maddrax/001.jpg');
	});

	it('shows placeholder for issues without cover', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: [mockIssues[1]],
			page: 1,
			per_page: 50,
			total: 1
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-grid')).toBeInTheDocument();
		});

		expect(screen.getByLabelText('Kein Cover verfügbar')).toBeInTheDocument();
	});

	it('shows empty state when no issues', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('empty-issues')).toHaveTextContent('Noch keine Hefte verfügbar.');
		});
	});

	it.each(['maddrax', ''])('explains that there is no series "%s"', async (slug) => {
		mockPage.set(address(slug));
		vi.mocked(fetchSeries).mockResolvedValue([]);
		render(SeriesSlugPage);

		expect(await screen.findByTestId('series-not-found')).toHaveTextContent(
			'Diese Serie gibt es nicht, oder sie ist noch nicht freigegeben.'
		);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Serie nicht gefunden');
		expect(document.title).toBe('Serie nicht gefunden – LILLY');
		expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
	});

	it('loads the series again after a failure', async () => {
		vi.mocked(fetchSeries)
			.mockRejectedValueOnce(new UserError('Nicht erreichbar'))
			.mockResolvedValueOnce(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			total: 2,
			page: 1,
			per_page: 50
		});
		render(SeriesSlugPage);
		expect(await screen.findByRole('alert')).toHaveTextContent('Nicht erreichbar');
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('issues-grid')).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Maddrax');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('keeps the series and the shown page when another page cannot be loaded', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues)
			.mockResolvedValueOnce({ data: mockIssues, total: 100, page: 1, per_page: 50 })
			.mockRejectedValueOnce(new UserError('Nicht erreichbar'))
			.mockResolvedValueOnce({ data: [mockIssues[1]], total: 100, page: 2, per_page: 50 });
		render(SeriesSlugPage);
		const pages = within(await screen.findByTestId('pagination'));
		await userEvent.click(pages.getByRole('button', { name: 'Weiter' }));

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Nicht erreichbar');
		expect(screen.getByTestId('series-header')).toBeInTheDocument();
		expect(screen.getAllByTestId('issue-card')).toHaveLength(2);
		expect(screen.getByTestId('pagination')).toHaveTextContent('Seite 1 von 2');
		expect(screen.getByTestId('pagination')).toAppearBefore(alert);

		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		await waitFor(() => expect(screen.getAllByTestId('issue-card')).toHaveLength(1));
		expect(vi.mocked(fetchSeriesIssues).mock.lastCall?.[1]).toBe(2);
		expect(screen.getByTestId('pagination')).toHaveTextContent('Seite 2 von 2');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('shows error on fetch failure', async () => {
		vi.mocked(fetchSeries).mockRejectedValue(new Error('Network error'));

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Serie konnte nicht geladen werden. Bitte versuche es erneut.'
			);
		});
	});

	it('does not render pagination for single page', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-grid')).toBeInTheDocument();
		});

		expect(screen.queryByTestId('pagination')).not.toBeInTheDocument();
		expect(screen.queryByTestId('issue-jump')).not.toBeInTheDocument();
	});

	it('handles series without optional metadata fields', async () => {
		const minimalSeries = [
			{
				...mockSeriesList[0],
				publisher: null,
				genre: null,
				frequency: null,
				total_issues: null
			}
		];
		vi.mocked(fetchSeries).mockResolvedValue(minimalSeries);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-header')).toBeInTheDocument();
		});

		expect(screen.queryByText(/Verlag:/)).not.toBeInTheDocument();
		expect(screen.queryByText(/Genre:/)).not.toBeInTheDocument();
	});

	it('adds reading progress and marks for signed-in users only', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set([mockIssues[0].novels[0].id]));
		mockReading.fetchReadingProgress.mockResolvedValue([
			readingProgress({ series_id: 2, series_slug: 'other', series_name: 'Other' }),
			readingProgress({ published_count: 2, progress_percent: 50 })
		]);

		const anonymous = render(SeriesSlugPage);
		await waitFor(() => expect(screen.getByTestId('issues-grid')).toBeInTheDocument());
		expect(mockReading.fetchReadNovelIds).not.toHaveBeenCalled();
		expect(screen.queryByTestId('issue-read')).not.toBeInTheDocument();
		anonymous.unmount();

		mockAuth.isAuthenticated = true;
		render(SeriesSlugPage);
		expect(await screen.findByTestId('series-reading-progress')).toHaveTextContent('1 von 2');
		expect(screen.getAllByTestId('issue-read')).toHaveLength(1);
	});

	it('shows the series without reading data when that request fails', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});
		mockAuth.isAuthenticated = true;
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set([mockIssues[0].novels[0].id]));
		mockReading.fetchReadingProgress.mockRejectedValue(new Error('offline'));
		render(SeriesSlugPage);

		await waitFor(() => expect(screen.getByTestId('issues-grid')).toBeInTheDocument());
		expect(screen.queryByTestId('series-reading-progress')).not.toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('ignores reading data that arrives after switching to another series', async () => {
		const lateIds = Promise.withResolvers<Set<number>>();
		vi.mocked(fetchSeries).mockResolvedValue([
			...mockSeriesList,
			{ ...mockSeriesList[0], id: 2, name: 'Perry Rhodan', slug: 'perry-rhodan' }
		]);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});
		mockAuth.isAuthenticated = true;
		mockReading.fetchReadNovelIds.mockImplementation((slug: string) =>
			slug === 'maddrax' ? lateIds.promise : Promise.resolve(new Set())
		);
		mockReading.fetchReadingProgress.mockResolvedValue([
			readingProgress(),
			readingProgress({ series_id: 2, series_slug: 'perry-rhodan', read_count: 0 })
		]);
		render(SeriesSlugPage);
		await screen.findByRole('heading', { name: 'Maddrax' });

		mockPage.set(address('perry-rhodan'));
		expect(await screen.findByTestId('series-reading-progress')).toHaveTextContent('0 von 4');

		lateIds.resolve(new Set([mockIssues[0].novels[0].id]));
		await settle();

		expect(screen.getByTestId('series-reading-progress')).toHaveTextContent('0 von 4');
		expect(screen.queryByTestId('issue-read')).not.toBeInTheDocument();
	});

	describe('with several pages', () => {
		const numbered = (issue_number: number) => ({
			...mockIssues[1],
			id: 1_000 + issue_number,
			issue_number,
			title: `Titel ${issue_number}`
		});
		const TOTAL = 120;
		const card = (issue_number: number) =>
			screen.getByRole('link', { name: new RegExp(`Nr\\. ${issue_number} `) });
		const lastPage = () => vi.mocked(fetchSeriesIssues).mock.lastCall?.[1];
		let scrolled: { element: Element; options: unknown }[];

		async function show(query = '') {
			mockPage.set(address('maddrax', query));
			const result = render(SeriesSlugPage);
			await screen.findByTestId('issues-grid');
			return result;
		}

		async function jumpTo(value: string) {
			const input = screen.getByLabelText('Heft Nr.');
			await userEvent.clear(input);
			if (value) await userEvent.type(input, value);
			await userEvent.click(screen.getByRole('button', { name: 'Zeigen' }));
		}

		beforeEach(() => {
			scrolled = [];
			vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
				this: Element,
				options
			) {
				scrolled.push({ element: this, options });
			});
			vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
			vi.mocked(fetchSeriesIssues).mockImplementation(async (_slug, page = 1) => ({
				data: Array.from({ length: TOTAL }, (_, index) => numbered(index + 1)).slice(
					(page - 1) * 50,
					page * 50
				),
				page,
				per_page: 50,
				total: TOTAL
			}));
			vi.mocked(findIssuePage).mockImplementation(async (_slug, issue_number) =>
				issue_number > TOTAL ? null : Math.ceil(issue_number / 50)
			);
		});

		afterEach(() => vi.restoreAllMocks());

		it.each([
			['', 1],
			['?page=3', 3],
			['?page=0', 1],
			['?page=-1', 1],
			['?page=abc', 1],
			['?page=1.5', 1]
		])('opens the address "%s" on page %i', async (query, expected) => {
			await show(query);
			expect(fetchSeriesIssues).toHaveBeenCalledOnce();
			expect(lastPage()).toBe(expected);
			expect(screen.getByTestId('pagination')).toHaveTextContent(`Seite ${expected} von 3`);
			expect(screen.getByTestId('issues-heading')).toHaveTextContent(
				`Hefte, Seite ${expected} von 3`
			);
			expect(mockGoto).not.toHaveBeenCalled();
			// Nobody asked for a certain place on the page.
			expect(document.body).toHaveFocus();
			expect(scrolled).toEqual([]);
		});

		it('replaces a page after the last one', async () => {
			await show('?page=999');
			expect(mockGoto).toHaveBeenCalledExactlyOnceWith('/series/maddrax?page=3', {
				reset: false,
				replace: true
			});
			expect(screen.getByTestId('pagination')).toHaveTextContent('Seite 3 von 3');
			expect(screen.getAllByTestId('issue-card')).toHaveLength(20);
			expect(screen.queryByTestId('empty-issues')).not.toBeInTheDocument();
		});

		it('offers only the neighbouring pages and starts at the top of the next one', async () => {
			await show();
			const pages = within(screen.getByTestId('pagination'));
			expect(pages.getAllByRole('button').map((button) => button.textContent?.trim())).toEqual([
				'Zurück',
				'Weiter'
			]);
			await userEvent.click(pages.getByRole('button', { name: 'Weiter' }));
			expect(mockGoto).toHaveBeenLastCalledWith('/series/maddrax?page=2', { reset: false });
			const heading = await screen.findByRole('heading', { name: 'Hefte, Seite 2 von 3' });
			expect(heading).toBe(screen.getByTestId('issues-heading'));
			expect(heading).toHaveFocus();
			expect(scrolled).toEqual([{ element: heading, options: { block: 'start' } }]);

			// The first page needs no number.
			await userEvent.click(pages.getByRole('button', { name: 'Zurück' }));
			expect(mockGoto).toHaveBeenLastCalledWith('/series/maddrax', { reset: false });
		});

		it('leaves focus and position to the browser when the user goes back', async () => {
			await show();
			await userEvent.click(screen.getByRole('button', { name: 'Weiter' }));
			await screen.findByRole('heading', { name: 'Hefte, Seite 2 von 3' });
			scrolled = [];

			(document.activeElement as HTMLElement).blur();
			mockPage.set(address('maddrax'));
			await screen.findByRole('heading', { name: 'Hefte, Seite 1 von 3' });
			await settle();
			expect(document.body).toHaveFocus();
			expect(scrolled).toEqual([]);
		});

		it('shows an issue of another page', async () => {
			await show();
			await jumpTo('120');
			expect(findIssuePage).toHaveBeenCalledWith('maddrax', 120, undefined);
			expect(mockGoto).toHaveBeenCalledExactlyOnceWith('/series/maddrax?page=3', { reset: false });
			await waitFor(() => expect(card(120)).toHaveFocus());
			expect(card(120)).toHaveAttribute('data-highlighted');
			expect(scrolled).toEqual([{ element: card(120), options: { block: 'center' } }]);
			expect(document.querySelectorAll('[data-highlighted]')).toHaveLength(1);
		});

		it('shows an issue of the same page without a request and only for three seconds', async () => {
			await show();
			vi.useFakeTimers({ shouldAdvanceTime: true });
			try {
				await jumpTo('007');
				expect(card(7)).toHaveFocus();
				expect(card(7)).toHaveAttribute('data-highlighted');
				expect(findIssuePage).not.toHaveBeenCalled();
				expect(mockGoto).not.toHaveBeenCalled();

				await vi.advanceTimersByTimeAsync(2_000);
				await jumpTo('8');
				await vi.advanceTimersByTimeAsync(2_000);
				expect(card(7)).not.toHaveAttribute('data-highlighted');
				expect(card(8)).toHaveAttribute('data-highlighted');
				await vi.advanceTimersByTimeAsync(1_000);
				expect(card(8)).not.toHaveAttribute('data-highlighted');
			} finally {
				vi.useRealTimers();
			}
		});

		it.each([
			['9999', 'Heft 9999 ist in dieser Liste nicht enthalten.'],
			['', 'Bitte gib eine Heftnummer ein.'],
			['zwölf', 'Bitte gib eine Heftnummer ein.']
		])('explains why the input "%s" leads nowhere', async (value, message) => {
			await show('?page=2');
			await jumpTo(value);
			expect(await screen.findByTestId('issue-jump-error')).toHaveTextContent(message);
			const input = screen.getByTestId('issue-jump-input');
			expect(input).toHaveAccessibleDescription(message);
			expect(input).toHaveValue(value);
			expect(screen.getAllByTestId('issue-card')).toHaveLength(50);
			expect(mockGoto).not.toHaveBeenCalled();

			await jumpTo('60');
			expect(screen.queryByTestId('issue-jump-error')).not.toBeInTheDocument();
			expect(card(60)).toHaveFocus();
		});

		it('reports a search that failed', async () => {
			vi.mocked(findIssuePage).mockRejectedValueOnce(new TypeError('Failed to fetch'));
			await show();
			await jumpTo('120');
			expect(await screen.findByTestId('issue-jump-error')).toHaveTextContent(
				'Das Heft konnte nicht gesucht werden. LILLY ist gerade nicht erreichbar.'
			);
			expect(screen.getByRole('button', { name: 'Zeigen' })).toBeEnabled();
		});

		it.each(['leaves the page', 'opens another page'])(
			'forgets the search when the user %s in the meantime',
			async (action) => {
				const answer = Promise.withResolvers<number | null>();
				vi.mocked(findIssuePage).mockReturnValueOnce(answer.promise);
				const { unmount } = await show();
				await jumpTo('120');
				if (action === 'leaves the page') unmount();
				else {
					mockPage.set(address('maddrax', '?page=2'));
					await screen.findByRole('heading', { name: 'Hefte, Seite 2 von 3' });
				}
				answer.resolve(3);
				await settle();
				expect(mockGoto).not.toHaveBeenCalled();
			}
		);

		it('loads the page of the address again after a failure', async () => {
			await show();
			vi.mocked(fetchSeriesIssues).mockRejectedValueOnce(new UserError('Nicht erreichbar'));
			const pages = within(screen.getByTestId('pagination'));
			await userEvent.click(pages.getByRole('button', { name: 'Weiter' }));
			await screen.findByRole('alert');
			expect(screen.getByTestId('pagination')).toHaveTextContent('Seite 1 von 3');

			// The address names page 2 already, so there is nothing to navigate to.
			mockGoto.mockClear();
			await userEvent.click(pages.getByRole('button', { name: 'Weiter' }));
			expect(await screen.findByRole('heading', { name: 'Hefte, Seite 2 von 3' })).toHaveFocus();
			expect(mockGoto).not.toHaveBeenCalled();
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		});

		it('shows an issue of the visible list although the address names a page that failed', async () => {
			await show();
			vi.mocked(fetchSeriesIssues).mockRejectedValueOnce(new UserError('Nicht erreichbar'));
			await userEvent.click(screen.getByRole('button', { name: 'Weiter' }));
			await screen.findByRole('alert');
			await jumpTo('7');
			expect(mockGoto).toHaveBeenLastCalledWith('/series/maddrax', { reset: false });
			await waitFor(() => expect(card(7)).toHaveFocus());
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		});

		it('keeps the edition while paging and starts another one on its first page', async () => {
			vi.mocked(fetchSeries).mockResolvedValue([sinclair]);
			mockPage.set(address('john-sinclair', '?edition=2&page=2'));
			render(SeriesSlugPage);
			await screen.findByTestId('issues-grid');
			expect(fetchSeriesIssues).toHaveBeenLastCalledWith('john-sinclair', 2, undefined, '2');
			expect(screen.getByRole('link', { name: '1. Auflage' })).toHaveAttribute(
				'href',
				'/series/john-sinclair'
			);
			await userEvent.click(screen.getByRole('button', { name: 'Weiter' }));
			expect(mockGoto).toHaveBeenLastCalledWith('/series/john-sinclair?edition=2&page=3', {
				reset: false
			});
			await screen.findByRole('heading', { name: 'Hefte, Seite 3 von 3' });

			const answer = Promise.withResolvers<number | null>();
			vi.mocked(findIssuePage).mockReturnValueOnce(answer.promise);
			await jumpTo('5');
			expect(findIssuePage).toHaveBeenLastCalledWith('john-sinclair', 5, '2');
			mockGoto.mockClear();
			mockPage.set(address('john-sinclair'));
			await screen.findByRole('heading', { name: 'Hefte, Seite 1 von 3' });
			answer.resolve(2);
			await settle();
			expect(mockGoto).not.toHaveBeenCalled();
			expect(fetchSeriesIssues).toHaveBeenLastCalledWith('john-sinclair', 1, undefined, undefined);
		});
	});

	describe('with several editions', () => {
		const pageOf = (...data: (typeof firstSkulls)[]) => ({
			data,
			page: 1,
			per_page: 50,
			total: data.length
		});

		beforeEach(() => {
			vi.mocked(fetchSeries).mockResolvedValue([sinclair]);
			vi.mocked(fetchSeriesIssues).mockImplementation(async (_slug, _page, _perPage, edition) =>
				edition === '2' ? pageOf(secondSkulls, secondDouble) : pageOf(firstSkulls)
			);
		});

		it('shows the main edition by default and the one in the address after a switch', async () => {
			mockPage.set(address('john-sinclair'));
			render(SeriesSlugPage);

			expect(await screen.findByText('Nr. 58 · 1. Auflage')).toBeInTheDocument();
			expect(screen.getByRole('link', { name: '1. Auflage' })).toHaveAttribute('aria-current');
			const second = screen.getByRole('link', { name: '2. Auflage' });
			expect(second).toHaveAttribute('href', '/series/john-sinclair?edition=2');
			expect(document.title).toBe('John Sinclair – LILLY');

			mockPage.set(address('john-sinclair', '?edition=2'));
			expect(await screen.findByText('Nr. 13/14 · 2. Auflage')).toBeInTheDocument();
			expect(screen.queryByText('Nr. 58 · 1. Auflage')).not.toBeInTheDocument();
			expect(fetchSeriesIssues).toHaveBeenLastCalledWith('john-sinclair', 1, undefined, '2');
			// The switch stays in place, so that the focus is not lost.
			expect(second).toBeInTheDocument();
			expect(second).toHaveAttribute('aria-current', 'true');
			expect(screen.getByTestId('edition-hint')).toHaveTextContent(
				'2. Auflage (grüner Rand): 2 Hefte'
			);
			expect(document.title).toBe('John Sinclair, 2. Auflage – LILLY');
		});

		it('explains unknown and empty editions', async () => {
			mockPage.set(address('john-sinclair', '?edition=9'));
			render(SeriesSlugPage);
			expect(await screen.findByTestId('edition-unknown')).toHaveTextContent(
				'Diese Auflage ist nicht verfügbar. 1. Auflage anzeigen'
			);
			expect(fetchSeriesIssues).not.toHaveBeenCalled();
			expect(screen.queryByTestId('empty-issues')).not.toBeInTheDocument();

			vi.mocked(fetchSeriesIssues).mockResolvedValue(pageOf());
			mockPage.set(address('john-sinclair', '?edition=3'));
			expect(await screen.findByTestId('empty-issues')).toHaveTextContent(
				'Für die Ausgabe „3. Auflage“ sind noch keine Hefte verfügbar.'
			);
		});

		it('keeps the switch usable when the issues of an edition cannot be loaded', async () => {
			vi.mocked(fetchSeriesIssues).mockRejectedValueOnce(new UserError('Nicht erreichbar'));
			mockPage.set(address('john-sinclair', '?edition=2'));
			render(SeriesSlugPage);
			expect(await screen.findByTestId('error-message')).toHaveTextContent('Nicht erreichbar');

			mockPage.set(address('john-sinclair'));
			expect(await screen.findByText('Nr. 58 · 1. Auflage')).toBeInTheDocument();
			expect(screen.queryByTestId('error-message')).not.toBeInTheDocument();
		});

		it('offers no switch for a series with a single active edition', async () => {
			vi.mocked(fetchSeries).mockResolvedValue([
				{ ...sinclair, active_editions: sinclair.active_editions!.slice(0, 1) }
			]);
			mockPage.set(address('john-sinclair'));
			render(SeriesSlugPage);

			await screen.findByTestId('issues-grid');
			expect(screen.queryByTestId('edition-switch')).not.toBeInTheDocument();
			expect(screen.queryByTestId('edition-hint')).not.toBeInTheDocument();
		});
	});
});
