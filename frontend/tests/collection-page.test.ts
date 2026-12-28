import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import CollectionPage from '../src/routes/collection/+page.svelte';
import { activateWaitingServiceWorker } from '#lib/offline/pwa.svelte.js';
import { mockWaitingUpdate } from './fixtures/pwa-update';
import { secondSkulls, sinclair, sinclairEntry } from './fixtures/editions';
import { novelsOf, readingStatus } from './fixtures/reading';
import { setTestURL } from '../test-support/navigation.svelte.js';

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

const mockGetAuthState = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState()
}));

const mockFetchCollection = vi.fn();
const mockFetchCollectionEntriesByIssue = vi.fn();
const mockAddToCollection = vi.fn();
const mockUpdateCollectionEntry = vi.fn();
const mockDeleteCollectionEntry = vi.fn();

vi.mock('#lib/api/collection.js', () => ({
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

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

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
		await screen.findByText('Save failed');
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
			expect(screen.getByTestId('collection-error')).toBeInTheDocument();
			expect(screen.getByText('Network error')).toBeInTheDocument();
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
			expect(goto).toHaveBeenCalledWith('/login');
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

		await waitFor(() => {
			expect(mockDeleteCollectionEntry).toHaveBeenCalledWith(1);
		});
	});

	it('closes detail sheet when backdrop is clicked', async () => {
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

		await waitFor(() => {
			expect(screen.getByTestId('detail-sheet-backdrop')).toBeInTheDocument();
		});

		await screen.getByTestId('detail-sheet-backdrop').click();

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
