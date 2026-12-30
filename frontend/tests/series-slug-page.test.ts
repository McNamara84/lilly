import { fromStore, writable } from 'svelte/store';
import { describe, it, expect, vi, beforeEach } from 'vitest';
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
	fetchSeriesIssues: vi.fn()
}));

import { fetchSeries, fetchSeriesIssues } from '#lib/api/series.js';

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

	it('leaves out unknown metadata instead of showing placeholders', async () => {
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
		await userEvent.click(pages.getByRole('button', { name: '2' }));

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Nicht erreichbar');
		expect(screen.getByTestId('series-header')).toBeInTheDocument();
		expect(screen.getAllByTestId('issue-card')).toHaveLength(2);
		expect(pages.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByTestId('pagination')).toAppearBefore(alert);

		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		await waitFor(() => expect(screen.getAllByTestId('issue-card')).toHaveLength(1));
		expect(vi.mocked(fetchSeriesIssues).mock.lastCall?.[1]).toBe(2);
		expect(pages.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');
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

	it('renders pagination for multiple pages', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		// 120 total issues = 3 pages at 50 per page
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 120
		});

		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('pagination')).toBeInTheDocument();
		});

		const pageButtons = screen.getAllByRole('button');
		expect(pageButtons).toHaveLength(3);
		expect(pageButtons[0]).toHaveAttribute('aria-current', 'page');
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
	});

	it('calls fetchSeriesIssues on pagination click', async () => {
		vi.mocked(fetchSeries).mockResolvedValue(mockSeriesList);
		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 120
		});

		const user = userEvent.setup();
		render(SeriesSlugPage);

		await waitFor(() => {
			expect(screen.getByTestId('pagination')).toBeInTheDocument();
		});

		vi.mocked(fetchSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 2,
			per_page: 50,
			total: 120
		});

		const page2Button = screen.getByRole('button', { name: '2' });
		await user.click(page2Button);

		expect(fetchSeriesIssues).toHaveBeenCalledWith('maddrax', 2, undefined, undefined);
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
