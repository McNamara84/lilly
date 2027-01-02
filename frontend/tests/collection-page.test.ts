import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import CollectionPage from '../src/routes/collection/+page.svelte';
import { activateWaitingServiceWorker } from '#lib/offline/pwa.svelte.js';
import { clickBeside } from './fixtures/dialog';
import { mockWaitingUpdate } from './fixtures/pwa-update';
import { secondSkulls, sinclair, sinclairEntry } from './fixtures/editions';
import { novelsOf, readingStatus } from './fixtures/reading';
import { pressBack, setTestURL, testPage } from '../test-support/navigation.svelte.js';
import { testOfflineStatus } from '../test-support/offline-status.svelte.js';

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

vi.mock('#lib/offline/status.svelte.js', async () => {
	const { testOfflineStatus } = await import('../test-support/offline-status.svelte.js');
	return { getOfflineStatus: () => testOfflineStatus };
});

const mockGetAuthState = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState()
}));

const mockFetchCollection = vi.fn();
const mockFetchStats = vi.fn();
const mockFetchCollectionEntriesByIssue = vi.fn();
const mockAddToCollection = vi.fn();
const mockUpdateCollectionEntry = vi.fn();
const mockDeleteCollectionEntry = vi.fn();

vi.mock('#lib/api/collection.js', () => ({
	fetchCollectionStats: () => mockFetchStats(),
	fetchCollection: (...args: unknown[]) => mockFetchCollection(...args),
	fetchCollectionEntriesByIssue: (...args: unknown[]) => mockFetchCollectionEntriesByIssue(...args),
	addToCollection: (...args: unknown[]) => mockAddToCollection(...args),
	updateCollectionEntry: (...args: unknown[]) => mockUpdateCollectionEntry(...args),
	deleteCollectionEntry: (...args: unknown[]) => mockDeleteCollectionEntry(...args)
}));

const mockFetchSeries = vi.fn();
const mockFetchIssue = vi.fn();

vi.mock('#lib/api/series.js', () => ({
	fetchSeries: () => mockFetchSeries(),
	fetchIssue: (...args: unknown[]) => mockFetchIssue(...args)
}));

const mockReading = vi.hoisted(() => ({
	fetchReadNovelIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

vi.mock('$app/navigation', async () => {
	const { testGoto } = await import('../test-support/navigation.svelte.js');
	return { goto: vi.fn(testGoto) };
});

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

function authedState() {
	return {
		isAuthenticated: true,
		user: {
			id: 1,
			email: 'test@test.com',
			display_name: 'Test',
			email_verified: true,
			role: 'user' as const
		},
		isLoading: false
	};
}

const sampleEntry = {
	id: 1,
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	novels: novelsOf(42),
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 1,
	condition_grade: 'Z2',
	status: 'owned',
	notes: null,
	created_at: '2026-03-22T10:00:00Z',
	updated_at: '2026-03-22T10:00:00Z'
};

function sampleEntries(count: number) {
	return Array.from({ length: count }, (_, index) => ({
		...sampleEntry,
		id: index + 1,
		issue_id: index + 1,
		issue_number: index + 1,
		title: `Heft ${index + 1}`
	}));
}

/** Answers like the server, always from the current content of `stock`. */
function serveCollection(stock: { current: object[] }) {
	mockFetchCollection.mockImplementation(async ({ page = 1, per_page = 50 }) => ({
		data: stock.current.slice((page - 1) * per_page, page * per_page),
		page,
		per_page,
		total: stock.current.length
	}));
}

const sampleIssue = {
	id: 42,
	series_id: 1,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	novels: novelsOf(42),
	cover_url: null,
	cover_local_path: null,
	source_wiki_url: null,
	authors: [],
	cycle: null,
	published_at: null,
	keywords: [],
	cover_artists: [],
	notes: []
};

describe('Collection Page', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('keeps editor changes protected through a failed save and releases them after a successful retry', async () => {
		const update = mockWaitingUpdate();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({ data: [sampleEntry], page: 1, per_page: 20, total: 1 });
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockUpdateCollectionEntry
			.mockRejectedValueOnce(new Error('Save failed'))
			.mockResolvedValueOnce(sampleEntry);
		render(CollectionPage);
		await fireEvent.click(await screen.findByTestId('cover-card'));
		const notes = await screen.findByTestId('notes-textarea');
		await fireEvent.input(notes, { target: { value: 'Unpersisted note' } });
		await fireEvent.click(screen.getByTestId('save-button'));
		await screen.findByText(/^Der Eintrag konnte nicht gespeichert werden\./);
		expect(notes).toHaveValue('Unpersisted note');
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByTestId('save-button'));
		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});
	beforeEach(() => {
		vi.clearAllMocks();
		setTestURL('/collection');
		mockFetchSeries.mockResolvedValue([]);
		mockFetchStats.mockResolvedValue({ series_stats: [] });
		mockFetchCollection.mockResolvedValue({ data: [], page: 1, per_page: 20, total: 0 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([sampleEntry]);
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set());
	});

	it('sets the page title', () => {
		mockGetAuthState.mockReturnValue(authedState());
		render(CollectionPage);

		expect(document.title).toContain('Sammlung');
	});

	it('renders the collection heading', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		render(CollectionPage);

		expect(screen.getByTestId('collection-title')).toHaveTextContent('Meine Sammlung');
	});

	it('shows the add button that links to /collection/add', () => {
		mockGetAuthState.mockReturnValue(authedState());
		render(CollectionPage);

		const fab = screen.getByTestId('collection-fab');
		expect(fab).toHaveAttribute('href', '/collection/add');
		expect(fab).toHaveTextContent('Hinzufügen');
	});

	it('shows loading state initially', () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockReturnValue(new Promise(() => {}));
		render(CollectionPage);

		expect(screen.getByTestId('cover-grid-skeleton')).toBeInTheDocument();
	});

	it('shows empty grid when collection is empty', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('cover-grid-empty')).toBeInTheDocument();
		});
	});

	it('renders collection entries after loading', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry, { ...sampleEntry, id: 2, issue_number: 43, title: 'Zweites Heft' }],
			page: 1,
			per_page: 20,
			total: 2
		});
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getAllByTestId('cover-card')).toHaveLength(2);
		});
	});

	it('shows total count after loading', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByText(/1 von 1 Einträgen/)).toBeInTheDocument();
		});
	});

	it('shows error message on fetch failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockRejectedValue(new Error('Network error'));
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('collection-error')).toHaveTextContent(
				'Die Sammlung konnte nicht geladen werden. Bitte versuche es erneut.'
			);
		});
	});

	it('redirects unauthenticated users to login', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			user: null,
			isLoading: false
		});

		render(CollectionPage);

		await waitFor(() => {
			expect(goto).toHaveBeenCalledWith('/login', { replace: true });
		});
	});

	it('opens detail sheet when a card is selected', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getAllByTestId('cover-card')).toHaveLength(1);
		});

		// Click the cover card to trigger handleSelect
		const card = screen.getByTestId('cover-card');
		await card.click();

		await waitFor(() => {
			expect(mockFetchIssue).toHaveBeenCalledWith(42);
		});

		// The detail sheet should appear
		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		});
	});

	it('selects another copy and switches to adding an additional copy', async () => {
		const secondEntry = {
			...sampleEntry,
			id: 2,
			copy_number: 2,
			notes: 'Variantcover 2024'
		};
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchCollectionEntriesByIssue.mockResolvedValue([sampleEntry, secondEntry]);
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(CollectionPage);

		await screen.findByTestId('cover-card');
		await screen.getByTestId('cover-card').click();
		await screen.findByTestId('edition-entry-list');
		await screen.getByRole('button', { name: /Exemplar 2/ }).click();
		await waitFor(() =>
			expect(screen.getByTestId('notes-textarea')).toHaveValue('Variantcover 2024')
		);

		await screen.getByTestId('add-copy-button').click();
		await waitFor(() => expect(screen.getByTestId('save-button')).toHaveTextContent('Hinzufügen'));
		expect(screen.getByTestId('notes-textarea')).toHaveValue('');
	});

	it('calls updateCollectionEntry on save from detail sheet', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('cover-card')).toBeInTheDocument();
		});

		await screen.getByTestId('cover-card').click();

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		});

		// Click save button in the sheet
		await screen.getByTestId('save-button').click();

		await waitFor(() => {
			expect(mockUpdateCollectionEntry).toHaveBeenCalledOnce();
		});
	});

	it('changes an entry that was added offline instead of adding another copy', async () => {
		const pending = { ...sampleEntry, id: -5, notes: 'Offline', sync_state: 'pending' };
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({ data: [pending], page: 1, per_page: 100, total: 1 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([pending]);
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
		render(CollectionPage);

		await (await screen.findByTestId('cover-card')).click();
		expect(await screen.findByTestId('notes-textarea')).toHaveValue('Offline');
		await screen.getByTestId('save-button').click();

		await waitFor(() =>
			expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(
				-5,
				expect.objectContaining({ notes: 'Offline' })
			)
		);
		expect(mockAddToCollection).not.toHaveBeenCalled();
	});

	it('calls addToCollection on save when entry is missing', async () => {
		const missingEntry = {
			...sampleEntry,
			id: 0,
			status: 'missing',
			copy_number: null,
			condition_grade: null,
			created_at: null,
			updated_at: null
		};
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [missingEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntriesByIssue.mockResolvedValue([]);
		mockAddToCollection.mockResolvedValue(sampleEntry);
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('cover-card')).toBeInTheDocument();
		});

		await screen.getByTestId('cover-card').click();

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		});

		await screen.getByTestId('save-button').click();

		await waitFor(() => {
			expect(mockAddToCollection).toHaveBeenCalledOnce();
			expect(mockUpdateCollectionEntry).not.toHaveBeenCalled();
		});
	});

	it('calls deleteCollectionEntry on delete from detail sheet', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('cover-card')).toBeInTheDocument();
		});

		await screen.getByTestId('cover-card').click();

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		});

		// Click delete button in the sheet
		await screen.getByTestId('delete-button').click();
		await fireEvent.click(await screen.findByTestId('confirm-button'));

		await waitFor(() => {
			expect(mockDeleteCollectionEntry).toHaveBeenCalledWith(1);
		});
	});

	it('keeps the loaded entries when going back closes the details', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(3) });
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: 2 });
		render(CollectionPage);
		await fireEvent.click((await screen.findAllByTestId('cover-card'))[1]);
		await screen.findByTestId('issue-detail-sheet');
		await waitFor(() => expect(testPage.state.layer).toBeTruthy());
		const requests = mockFetchCollection.mock.calls.length;

		await pressBack();
		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		expect(mockFetchCollection).toHaveBeenCalledTimes(requests);
		await waitFor(() => expect(screen.getAllByTestId('cover-card')[1]).toHaveFocus());
	});

	describe('focus after the details are closed', () => {
		const cards = () => screen.getAllByTestId('cover-card');

		/** Opens an entry of the list and answers the next requests from `stock`. */
		async function openEntry(stock: { current: object[] }, index: number) {
			mockGetAuthState.mockReturnValue(authedState());
			serveCollection(stock);
			mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: index + 1 });
			mockFetchCollectionEntriesByIssue.mockResolvedValue([stock.current[index]]);
			mockDeleteCollectionEntry.mockResolvedValue(undefined);
			render(CollectionPage);
			await fireEvent.click((await screen.findAllByTestId('cover-card'))[index]);
			await screen.findByTestId('issue-detail-sheet');
		}

		it('returns to the opened entry', async () => {
			await openEntry({ current: sampleEntries(3) }, 1);
			await fireEvent.click(screen.getByTestId('sheet-close-button'));
			await waitFor(() => expect(cards()[1]).toHaveFocus());
		});

		it.each([
			['the next entry after a removal', 3, 1, 'Heft 3'],
			['the previous entry after the last one is removed', 3, 2, 'Heft 2']
		])('goes to %s', async (_name, count, index, title) => {
			const stock = { current: sampleEntries(count) };
			await openEntry(stock, index);
			stock.current = stock.current.toSpliced(index, 1);
			await fireEvent.click(screen.getByTestId('delete-button'));
			await fireEvent.click(await screen.findByTestId('confirm-button'));
			await waitFor(() => expect(cards()).toContain(document.activeElement));
			expect(document.activeElement).toHaveTextContent(title);
		});

		it('goes to the heading when the list is empty', async () => {
			const stock = { current: sampleEntries(1) };
			await openEntry(stock, 0);
			stock.current = [];
			await fireEvent.click(screen.getByTestId('delete-button'));
			await fireEvent.click(await screen.findByTestId('confirm-button'));
			await waitFor(() => expect(screen.getByTestId('collection-title')).toHaveFocus());
		});

		it('goes to a neighbour when the refreshed list no longer has the entry', async () => {
			const stock = { current: sampleEntries(3) };
			await openEntry(stock, 1);
			mockUpdateCollectionEntry.mockResolvedValue({ ...stock.current[1], status: 'wanted' });
			const refreshed = Promise.withResolvers<unknown>();
			mockFetchCollection.mockReturnValueOnce(refreshed.promise);
			await fireEvent.click(screen.getByTestId('save-button'));
			await waitFor(() => expect(cards()[1]).toHaveFocus());

			const data = stock.current.toSpliced(1, 1);
			refreshed.resolve({ data, page: 1, per_page: 100, total: 2 });
			await waitFor(() => expect(cards()).toHaveLength(2));
			await waitFor(() => expect(cards()[1]).toHaveFocus());
		});

		it('does not take the focus away after the user has gone on', async () => {
			const stock = { current: sampleEntries(3) };
			await openEntry(stock, 1);
			mockUpdateCollectionEntry.mockResolvedValue(stock.current[1]);
			const refreshed = Promise.withResolvers<unknown>();
			mockFetchCollection.mockReturnValueOnce(refreshed.promise);
			await fireEvent.click(screen.getByTestId('save-button'));
			await waitFor(() => expect(cards()[1]).toHaveFocus());

			screen.getByTestId('collection-fab').focus();
			const data = stock.current.toSpliced(1, 1);
			refreshed.resolve({ data, page: 1, per_page: 100, total: 2 });
			await waitFor(() => expect(cards()).toHaveLength(2));
			expect(screen.getByTestId('collection-fab')).toHaveFocus();
		});
	});

	it('adds one copy on a double click', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		const missing = { ...sampleEntry, id: 0, status: 'missing', copy_number: null };
		serveCollection({ current: [missing] });
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntriesByIssue.mockResolvedValue([]);
		// Offline, the entry exists at once.
		mockAddToCollection.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			return { ...sampleEntry, id: -1 };
		});
		render(CollectionPage);
		await fireEvent.click(await screen.findByTestId('cover-card'));
		await userEvent.dblClick(await screen.findByTestId('save-button'));
		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		expect(mockAddToCollection).toHaveBeenCalledOnce();
	});

	it('explains when the details cannot be opened', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(1) });
		mockFetchIssue.mockRejectedValueOnce(new UserError('Heft ist offline nicht verfügbar'));
		render(CollectionPage);
		await fireEvent.click(await screen.findByTestId('cover-card'));
		expect(await screen.findByTestId('collection-error')).toHaveTextContent(
			'Heft ist offline nicht verfügbar'
		);
		expect(screen.getByTestId('cover-card')).toBeInTheDocument();

		setTestURL('/collection?status=owned');
		await waitFor(() => expect(screen.queryByTestId('collection-error')).not.toBeInTheDocument());
	});

	it('closes the details with a click beside them', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('cover-card')).toBeInTheDocument();
		});

		await screen.getByTestId('cover-card').click();

		await clickBeside(await screen.findByTestId('issue-detail-sheet'));

		await waitFor(() => {
			expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument();
		});
	});

	it('renders filter bar', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		render(CollectionPage);

		await waitFor(() => {
			expect(screen.getByTestId('collection-filter-bar')).toBeInTheDocument();
		});
	});

	it('shows per-series totals and preserves the status when switching to another series', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		setTestURL('/collection?series_slug=john-sinclair&edition=2&status=missing');
		mockFetchSeries.mockResolvedValue([
			sinclair,
			{ id: 5, slug: 'maddrax', name: 'Maddrax', total_issues: 120 }
		]);
		mockFetchStats.mockResolvedValueOnce({
			series_stats: [{ series_id: 5, owned_count: 3, total_in_series: 120, progress_percent: 2.5 }]
		});
		render(CollectionPage);
		const picker = await screen.findByRole('navigation', { name: 'Schnellauswahl' });
		const target = await within(picker).findByRole('link', { name: /Maddrax 3 von 120/ });
		expect(target).toHaveAttribute('href', '/collection?series_slug=maddrax&status=missing');
		expect(within(picker).getByRole('link', { current: true })).toHaveAttribute(
			'href',
			'/collection?series_slug=john-sinclair&edition=2&status=missing'
		);
	});

	it('shows owned copies without a percentage if the size of the series is unknown', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([
			{ id: 5, slug: 'weitere-serie', name: 'Weitere Serie', total_issues: null },
			{ id: 6, slug: 'neu', name: 'Neu', total_issues: null }
		]);
		mockFetchStats.mockResolvedValueOnce({
			series_stats: [
				{ series_id: 5, owned_count: 3, total_in_series: null, progress_percent: null }
			]
		});
		render(CollectionPage);
		const picker = await screen.findByRole('navigation', { name: 'Schnellauswahl' });
		expect(
			await within(picker).findByRole('link', { name: 'Weitere Serie 3 gesammelt' })
		).toHaveAttribute('href', '/collection?series_slug=weitere-serie');
		expect(within(picker).getByRole('link', { name: 'Neu' })).toHaveAttribute(
			'href',
			'/collection?series_slug=neu'
		);
	});

	it('keeps series navigation when the statistics could not be loaded', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([
			{ id: 5, slug: 'maddrax', name: 'Maddrax', total_issues: 120 }
		]);
		mockFetchStats.mockRejectedValueOnce(new Error('unavailable'));
		render(CollectionPage);
		expect(await screen.findByRole('link', { name: 'Maddrax 120 Hefte' })).toHaveAttribute(
			'href',
			'/collection?series_slug=maddrax'
		);
	});
	it('writes filter changes to a canonical collection URL', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([{ id: 1, slug: 'maddrax', name: 'Maddrax' }]);
		render(CollectionPage);

		const series = await screen.findByLabelText('Serie');
		await waitFor(() => expect(series).toContainHTML('Maddrax'));
		await fireEvent.change(series, { target: { value: 'maddrax' } });

		expect(goto).toHaveBeenCalledWith('/collection?series_slug=maddrax', {
			replace: false,
			reset: false
		});
	});

	it('keeps one history entry while the same text is typed', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue(authedState());
		vi.useFakeTimers();
		try {
			render(CollectionPage);
			const title = screen.getByTestId('title-filter');
			await fireEvent.input(title, { target: { value: 'Ber' } });
			await vi.advanceTimersByTimeAsync(300);
			await fireEvent.input(title, { target: { value: 'Berlin' } });
			await vi.advanceTimersByTimeAsync(300);
		} finally {
			vi.useRealTimers();
		}

		expect(vi.mocked(goto).mock.calls).toEqual([
			['/collection?title=Ber', { replace: false, reset: false }],
			['/collection?title=Berlin', { replace: true, reset: false }]
		]);
	});

	it('loads one hundred entries per request', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(250) });
		render(CollectionPage);

		expect(await screen.findAllByTestId('cover-card')).toHaveLength(100);
		expect(mockFetchCollection.mock.calls[0][0]).toEqual({ page: 1, per_page: 100 });
		expect(screen.getByTestId('collection-count')).toHaveTextContent('100 von 250 Einträgen');

		await fireEvent.click(screen.getByTestId('collection-load-more'));
		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(200));
		await fireEvent.click(screen.getByTestId('collection-load-more'));
		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(250));
		expect(screen.queryByTestId('collection-load-more')).not.toBeInTheDocument();
	});

	it('offers a retry below the list when more entries cannot be loaded', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(150) });
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');
		mockFetchCollection.mockRejectedValueOnce(new Error('Unavailable'));

		await fireEvent.click(screen.getByTestId('collection-load-more'));
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Weitere Einträge konnten nicht geladen werden.'
		);
		expect(screen.getAllByTestId('cover-card')).toHaveLength(100);
		await fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(150));
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('keeps the list while a saved change is confirmed', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		const stock = { current: sampleEntries(250) };
		serveCollection(stock);
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: 150 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([stock.current[149]]);
		const saved = { ...sampleEntry, ...stock.current[149], condition_grade: 'Z4' };
		mockUpdateCollectionEntry.mockResolvedValue(saved);
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');
		await fireEvent.click(screen.getByTestId('collection-load-more'));
		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(200));
		const grid = screen.getByTestId('cover-grid');
		const confirmation = Promise.withResolvers<unknown>();
		mockFetchCollection.mockReturnValueOnce(confirmation.promise);

		await fireEvent.click(screen.getAllByTestId('cover-card')[149]);
		await fireEvent.click(await screen.findByTestId('save-button'));

		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		expect(screen.queryByTestId('cover-grid-skeleton')).not.toBeInTheDocument();
		expect(within(screen.getAllByTestId('cover-card')[149]).getByText('Z4')).toBeInTheDocument();

		stock.current = stock.current.with(149, { ...saved, title: 'Confirmed' });
		confirmation.resolve({ data: stock.current.slice(0, 100), page: 1, per_page: 100, total: 250 });
		await screen.findByText('Confirmed');
		expect(screen.getAllByTestId('cover-card')).toHaveLength(200);
		expect(screen.getByTestId('cover-grid')).toBe(grid);
	});

	it('removes an added issue from the missing ones at once', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([{ id: 1, slug: 'maddrax', name: 'Maddrax' }]);
		const missing = sampleEntries(3).map((row) => ({
			...row,
			id: 0,
			status: 'missing',
			copy_number: null,
			condition_grade: null
		}));
		serveCollection({ current: missing });
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: 2 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([]);
		mockAddToCollection.mockResolvedValue({ ...sampleEntry, id: 7, issue_id: 2 });
		setTestURL('/collection?series_slug=maddrax&status=missing');
		render(CollectionPage);
		await fireEvent.click((await screen.findAllByTestId('cover-card'))[1]);
		mockFetchCollection.mockReturnValueOnce(new Promise(() => {}));

		await fireEvent.click(await screen.findByTestId('save-button'));

		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(2));
		expect(screen.queryByText('Heft 2')).not.toBeInTheDocument();
		expect(screen.getByTestId('collection-count')).toHaveTextContent('2 von 2 Einträgen');
	});

	it('removes a deleted entry at once, but keeps the original of an added copy', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(2) });
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: 1 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([sampleEntries(1)[0]]);
		mockAddToCollection.mockResolvedValue({ ...sampleEntry, id: 7, issue_id: 1, copy_number: 2 });
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		render(CollectionPage);
		await fireEvent.click((await screen.findAllByTestId('cover-card'))[0]);
		await fireEvent.click(await screen.findByTestId('add-copy-button'));
		mockFetchCollection.mockReturnValueOnce(new Promise(() => {}));
		await fireEvent.click(screen.getByTestId('save-button'));
		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		expect(screen.getAllByTestId('cover-card')).toHaveLength(2);

		await fireEvent.click(screen.getAllByTestId('cover-card')[0]);
		mockFetchCollection.mockReturnValueOnce(new Promise(() => {}));
		await fireEvent.click(await screen.findByTestId('delete-button'));
		await fireEvent.click(await screen.findByTestId('confirm-button'));
		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(1));
		expect(screen.queryByText('Heft 1')).not.toBeInTheDocument();
	});

	it('shows the result of a synchronisation without closing the details', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		const [first, second, third] = sampleEntries(3);
		const stock = {
			current: [
				{ ...first, sync_state: 'pending' },
				{ ...second, sync_state: 'pending' },
				third
			] as object[]
		};
		serveCollection(stock);
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, id: 3 });
		mockFetchCollectionEntriesByIssue.mockResolvedValue([third]);
		render(CollectionPage);
		expect(await screen.findAllByText('Ausstehend')).toHaveLength(2);
		const grid = screen.getByTestId('cover-grid');
		await fireEvent.click(screen.getAllByTestId('cover-card')[2]);
		await userEvent.type(await screen.findByTestId('notes-textarea'), 'Noch nicht gespeichert');

		stock.current = [first, { ...second, sync_state: 'conflict' }, { ...third, title: 'Neu' }];
		testOfflineStatus.collectionRevision++;

		await waitFor(() => expect(screen.queryByText('Ausstehend')).not.toBeInTheDocument());
		expect(screen.getByText('Konflikt')).toBeInTheDocument();
		expect(screen.getByTestId('cover-grid')).toBe(grid);
		expect(screen.getByTestId('notes-textarea')).toHaveValue('Noch nicht gespeichert');
		expect(mockFetchCollection).toHaveBeenCalledTimes(2);
	});

	it('starts a changed query at the first entry', async () => {
		const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(250) });
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');
		await fireEvent.click(screen.getByTestId('collection-load-more'));
		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(200));
		expect(scroll).not.toHaveBeenCalled();
		mockFetchCollection.mockClear();

		setTestURL('/collection?title=Heft');

		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(100));
		expect(mockFetchCollection.mock.calls.map(([params]) => params)).toEqual([
			{ title: 'Heft', page: 1, per_page: 100 }
		]);
		// Only scrolls when the start of the list lies above the visible area.
		expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
	});

	it('moves the focus to the first new entry after the button', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(250) });
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');

		await userEvent.click(screen.getByTestId('collection-load-more'));

		await waitFor(() => expect(screen.getAllByTestId('cover-card')[100]).toHaveFocus());
	});

	it('keeps the keyboard position when an automatic load removes the button', async () => {
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				constructor(private readonly report: IntersectionObserverCallback) {}
				observe(target: Element) {
					target.addEventListener('focus', () =>
						this.report([{ isIntersecting: true } as IntersectionObserverEntry], {} as never)
					);
				}
				disconnect() {}
			}
		);
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(150) });
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');

		screen.getByTestId('collection-load-more').focus();

		await waitFor(() => expect(screen.getAllByTestId('cover-card')[100]).toHaveFocus());
	});

	it.each([
		['the user', async () => screen.getByTestId('title-filter').focus()],
		['an automatic load', undefined]
	])('leaves the focus where %s has put it', async (_, moveFocus) => {
		let report: IntersectionObserverCallback = () => {};
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				constructor(callback: IntersectionObserverCallback) {
					report = callback;
				}
				observe() {}
				disconnect() {}
			}
		);
		mockGetAuthState.mockReturnValue(authedState());
		serveCollection({ current: sampleEntries(250) });
		render(CollectionPage);
		await screen.findAllByTestId('cover-card');
		const link = screen.getByTestId('collection-fab');
		link.focus();
		const secondPage = Promise.withResolvers<unknown>();
		mockFetchCollection.mockReturnValueOnce(secondPage.promise);

		if (moveFocus) {
			await userEvent.click(screen.getByTestId('collection-load-more'));
			await moveFocus();
		} else {
			report([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
		}
		secondPage.resolve({
			data: sampleEntries(250).slice(100, 200),
			page: 2,
			per_page: 100,
			total: 250
		});

		await waitFor(() => expect(screen.getAllByTestId('cover-card')).toHaveLength(200));
		expect(moveFocus ? screen.getByTestId('title-filter') : link).toHaveFocus();
	});

	it('ignores the page of an old link', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue(authedState());
		setTestURL('/collection?page=3&title=Eis');
		render(CollectionPage);

		await waitFor(() =>
			expect(goto).toHaveBeenCalledWith('/collection?title=Eis', { replace: true, reset: false })
		);
	});

	it.each(['success', 'failure'])(
		'keeps the latest results after a superseded %s',
		async (outcome) => {
			const previous = Promise.withResolvers<unknown>();
			const latest = Promise.withResolvers<unknown>();
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchCollection.mockReturnValueOnce(previous.promise).mockReturnValueOnce(latest.promise);
			render(CollectionPage);
			await waitFor(() => expect(mockFetchCollection).toHaveBeenCalledTimes(1));
			const previousSignal = mockFetchCollection.mock.calls[0][1] as AbortSignal;
			setTestURL('/collection?title=Newest');
			await waitFor(() => expect(mockFetchCollection).toHaveBeenCalledTimes(2));
			expect(previousSignal.aborted).toBe(true);
			latest.resolve({
				data: [{ ...sampleEntry, title: 'Newest result' }],
				page: 1,
				per_page: 50,
				total: 222
			});
			await screen.findByText('Newest result');
			if (outcome === 'success') {
				previous.resolve({ data: [sampleEntry], page: 1, per_page: 50, total: 1 });
			} else {
				previous.reject(new Error('Superseded failure'));
			}
			await previous.promise.catch(() => undefined);
			await waitFor(() =>
				expect(screen.queryByTestId('cover-grid-skeleton')).not.toBeInTheDocument()
			);
			expect(screen.getByText('Newest result')).toBeInTheDocument();
			expect(screen.getByText('1 von 222 Einträgen')).toBeInTheDocument();
			expect(screen.queryByText(sampleEntry.title)).not.toBeInTheDocument();
			expect(screen.queryByTestId('collection-error')).not.toBeInTheDocument();
		}
	);

	it.each(['success', 'failure', 'abort'])(
		'keeps a newer request loading after an old %s',
		async (outcome) => {
			const previous = Promise.withResolvers<unknown>();
			const latest = Promise.withResolvers<unknown>();
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchCollection.mockReturnValueOnce(previous.promise).mockReturnValueOnce(latest.promise);
			render(CollectionPage);
			await waitFor(() => expect(mockFetchCollection).toHaveBeenCalledTimes(1));
			setTestURL('/collection?author=Latest');
			await waitFor(() => expect(mockFetchCollection).toHaveBeenCalledTimes(2));
			if (outcome === 'success') {
				previous.resolve({ data: [sampleEntry], page: 1, per_page: 50, total: 1 });
			} else {
				previous.reject(
					outcome === 'abort'
						? new DOMException('Cancelled', 'AbortError')
						: new Error('Old failure')
				);
			}
			await previous.promise.catch(() => undefined);
			expect(screen.getByTestId('cover-grid-skeleton')).toBeInTheDocument();
			expect(screen.queryByTestId('collection-error')).not.toBeInTheDocument();
			expect(screen.getByLabelText('Autor')).toBeEnabled();
			latest.resolve({ data: [sampleEntry], page: 1, per_page: 50, total: 1 });
			await screen.findByText(sampleEntry.title);
		}
	);

	it('aborts the active request when the collection page is unmounted', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockReturnValueOnce(new Promise(() => {}));
		const { unmount } = render(CollectionPage);
		await waitFor(() => expect(mockFetchCollection).toHaveBeenCalledTimes(1));
		const signal = mockFetchCollection.mock.calls[0][1] as AbortSignal;
		expect(signal.aborted).toBe(false);
		unmount();
		expect(signal.aborted).toBe(true);
	});

	it('marks every copy of a read issue and removes the marks after a change', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry, { ...sampleEntry, id: 2, copy_number: 2 }],
			page: 1,
			per_page: 20,
			total: 2
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set([4201]));
		mockReading.setReadingStatus.mockResolvedValue(readingStatus(4201, 'unread'));
		render(CollectionPage);

		expect(await screen.findAllByTestId('read-badge')).toHaveLength(2);
		await fireEvent.click(screen.getAllByTestId('cover-card')[0]);
		const toggle = await screen.findByRole('switch', { name: 'Gelesen' });
		expect(toggle).toBeChecked();
		await fireEvent.click(toggle);

		await waitFor(() => expect(screen.queryAllByTestId('read-badge')).toHaveLength(0));
		expect(mockReading.setReadingStatus).toHaveBeenCalledWith(4201, 'unread');
		expect(mockUpdateCollectionEntry).not.toHaveBeenCalled();
		expect(mockDeleteCollectionEntry).not.toHaveBeenCalled();
	});

	it('locks only the reading switch when the reading status cannot be loaded', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchCollection.mockResolvedValue({
			data: [sampleEntry],
			page: 1,
			per_page: 20,
			total: 1
		});
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockReading.fetchReadNovelIds.mockRejectedValue(new Error('offline'));
		render(CollectionPage);

		await fireEvent.click(await screen.findByTestId('cover-card'));

		const toggle = await screen.findByRole('switch', { name: 'Gelesen' });
		expect(toggle).toHaveAttribute('aria-disabled', 'true');
		expect(toggle).toHaveAccessibleDescription('Der Lesestatus ist gerade nicht verfügbar.');
		expect(screen.getByTestId('save-button')).toBeEnabled();
	});

	it('explains what a chosen edition leaves out', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([sinclair]);
		const missing = sinclairEntry(0, secondSkulls, { status: 'missing', copy_number: null });
		mockFetchCollection.mockResolvedValue({ data: [missing], page: 1, per_page: 20, total: 1 });
		setTestURL('/collection?series_slug=john-sinclair&edition=2&status=missing');
		render(CollectionPage);

		expect(await screen.findByTestId('edition-hint')).toHaveTextContent(
			'Hefte, die dir in der Ausgabe „2. Auflage“ fehlen.'
		);
		expect(mockFetchCollection.mock.calls[0][0]).toMatchObject({ edition: '2', status: 'missing' });
		expect(screen.getByTestId('edition-label')).toHaveTextContent('2. Auflage');

		setTestURL('/collection?series_slug=john-sinclair&edition=2');
		await waitFor(() =>
			expect(screen.getByTestId('edition-hint')).toHaveTextContent('unter „Alle Auflagen“')
		);
	});

	it('replaces the technical message for an unknown edition', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue([sinclair]);
		mockFetchCollection.mockRejectedValue(new Error("Edition '9' not found"));
		setTestURL('/collection?series_slug=john-sinclair&edition=9');
		render(CollectionPage);

		expect(await screen.findByTestId('edition-unknown')).toHaveTextContent('nicht verfügbar');
		expect(screen.queryByTestId('collection-error')).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Alle Auflagen anzeigen' }));
		expect(goto).toHaveBeenCalledWith('/collection?series_slug=john-sinclair', {
			replace: false,
			reset: false
		});
	});
});
