import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import AddPage from '../src/routes/collection/add/+page.svelte';
import { queueCollectionCreate, synchronizeCollection } from '#lib/offline/collection.js';
import { replaceOfflineSnapshot } from '#lib/offline/database.js';
import {
	entry as offlineEntry,
	issue as offlineIssue,
	snapshot as offlineSnapshot
} from './fixtures/offline';
import { clickBeside } from './fixtures/dialog';
import { setTestURL } from '../test-support/navigation.svelte.js';
import { testOfflineStatus } from '../test-support/offline-status.svelte.js';
import { novelsOf, readingProgress, readingStatus, settle } from './fixtures/reading';
import {
	firstDragons,
	firstSkulls,
	secondDouble,
	secondSkulls,
	sinclair,
	sinclairEntry,
	thirdSkulls
} from './fixtures/editions';

vi.mock('#lib/offline/status.svelte.js', async () => {
	const { testOfflineStatus } = await import('../test-support/offline-status.svelte.js');
	return { getOfflineStatus: () => testOfflineStatus };
});

const mockGetAuthState = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState()
}));

const mockFetchSeries = vi.fn();
const mockFetchPreview = vi.fn();
const mockFetchAllSeriesIssues = vi.fn();

vi.mock('#lib/api/series.js', () => ({
	fetchSeries: () => mockFetchSeries(),
	fetchSeriesIssues: (...args: unknown[]) => mockFetchPreview(...args),
	fetchAllSeriesIssues: (...args: unknown[]) => mockFetchAllSeriesIssues(...args)
}));

const mockFetchAllCollectionEntries = vi.fn();
const mockAddToCollection = vi.fn();
const mockUpdateCollectionEntry = vi.fn();
const mockDeleteCollectionEntry = vi.fn();

vi.mock('#lib/api/collection.js', () => ({
	fetchAllCollectionEntries: (...args: unknown[]) => mockFetchAllCollectionEntries(...args),
	addToCollection: (...args: unknown[]) => mockAddToCollection(...args),
	updateCollectionEntry: (...args: unknown[]) => mockUpdateCollectionEntry(...args),
	deleteCollectionEntry: (...args: unknown[]) => mockDeleteCollectionEntry(...args)
}));

const mockReading = vi.hoisted(() => ({
	fetchReadNovelIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

vi.mock('$app/navigation', async () => {
	const { testGoto } = await import('../test-support/navigation.svelte.js');
	return { goto: vi.fn(testGoto) };
});

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const mockSeries = [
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
	},
	{
		id: 2,
		name: 'Perry Rhodan',
		slug: 'perry-rhodan',
		publisher: 'Pabel-Moewig',
		genre: 'Science-Fiction',
		frequency: 'weekly',
		total_issues: 3300,
		status: 'running',
		active: true,
		source_url: null
	}
];

const mockIssues = [
	{
		id: 100,
		series_id: 1,
		issue_number: 1,
		title: 'Dunkle Zukunft',
		novels: novelsOf(100),
		cover_url: null,
		cover_local_path: null,
		source_wiki_url: null,
		authors: [],
		cycle: null
	},
	{
		id: 101,
		series_id: 1,
		issue_number: 2,
		title: 'Der Gott der Lava',
		novels: novelsOf(101),
		cover_url: null,
		cover_local_path: null,
		source_wiki_url: null,
		authors: [],
		cycle: null
	}
];

function makeEntry(overrides: Record<string, unknown> = {}) {
	return {
		id: 10,
		issue_id: 100,
		issue_number: 1,
		title: 'Dunkle Zukunft',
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
		updated_at: '2026-03-22T10:00:00Z',
		...overrides
	};
}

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

async function selectMaddrax(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument());
	await user.click(screen.getAllByTestId('series-card')[0]);
	await waitFor(() => expect(screen.getByTestId('series-status-grid')).toBeInTheDocument());
}

describe('Collection Add Page', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		vi.clearAllMocks();
		setTestURL('/collection/add');
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchSeries.mockResolvedValue(mockSeries);
		mockFetchPreview.mockResolvedValue({ data: [] });
		mockFetchAllSeriesIssues.mockResolvedValue(mockIssues);
		mockFetchAllCollectionEntries.mockResolvedValue([]);
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set());
		mockReading.fetchReadingProgress.mockResolvedValue([]);
	});

	it('sets the page title for the series grid', () => {
		render(AddPage);

		expect(document.title).toContain('Serienraster');
	});

	it('shows series selection with issue totals initially', async () => {
		render(AddPage);

		expect(screen.getByTestId('add-title')).toHaveTextContent('Heft hinzufügen');
		await waitFor(() => expect(screen.getByTestId('series-selector')).toBeInTheDocument());
		expect(screen.getAllByTestId('series-card')).toHaveLength(2);
		expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument();
		expect(screen.getByText('Perry Rhodan')).toBeInTheDocument();
		expect(screen.getByText('620 Hefte')).toBeInTheDocument();
		expect(screen.getAllByRole('link', { name: 'Lücken anzeigen' })[0]).toHaveAttribute(
			'href',
			'/collection?series_slug=maddrax&status=missing'
		);
	});

	it('uses the first issue cover for the matching main series only', async () => {
		mockFetchPreview.mockResolvedValueOnce({
			data: [{ ...mockIssues[0], cover_local_path: '/media/1.jpg' }]
		});
		render(AddPage);
		const cover = await screen.findByAltText('Cover von #1: Dunkle Zukunft');
		expect(cover).toHaveAttribute('src', '/media/1.jpg');
		expect(cover.closest('button')).toHaveTextContent('Maddrax');
		expect(mockFetchPreview.mock.calls).toEqual([['maddrax', 1, 2]]);
	});

	it('omits an issue total when the series does not provide one', async () => {
		mockFetchSeries.mockResolvedValue([{ ...mockSeries[0], total_issues: 0 }]);

		render(AddPage);

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument()
		);
		expect(screen.queryByText('0 Hefte')).not.toBeInTheDocument();
	});

	it('shows loading, empty and error states for the series list', async () => {
		mockFetchSeries.mockReturnValueOnce(new Promise(() => {}));
		const loadingView = render(AddPage);
		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Serien …');
		loadingView.unmount();

		mockFetchSeries.mockResolvedValueOnce([]);
		const emptyView = render(AddPage);
		await waitFor(() =>
			expect(screen.getByTestId('empty-state')).toHaveTextContent('Noch keine Serien verfügbar.')
		);
		emptyView.unmount();

		mockFetchSeries.mockRejectedValueOnce(new Error('Server error'));
		render(AddPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Serien konnten nicht geladen werden.'
			)
		);
	});

	it('uses the fallback message for an untyped series loading failure', async () => {
		mockFetchSeries.mockRejectedValue('untyped failure');

		render(AddPage);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Serien konnten nicht geladen werden.'
			)
		);
	});

	it('loads issues and collection entries before showing the four-state grid', async () => {
		render(AddPage);
		const user = userEvent.setup();

		await selectMaddrax(user);

		expect(mockFetchAllSeriesIssues).toHaveBeenCalledWith('maddrax', undefined);
		expect(mockFetchAllCollectionEntries).toHaveBeenCalledWith('maddrax', expect.any(AbortSignal));
		expect(screen.getAllByTestId('series-status-cell')).toHaveLength(2);
		expect(screen.getByTestId('add-title')).toHaveTextContent('Maddrax');
		for (const status of ['owned', 'duplicate', 'wanted', 'missing']) {
			expect(screen.getByTestId(`legend-${status}`)).toBeInTheDocument();
		}
	});

	it('opens details for a missing issue without adding it immediately', async () => {
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);

		expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		expect(screen.getByTestId('save-button')).toHaveTextContent('Hinzufügen');
		expect(mockAddToCollection).not.toHaveBeenCalled();
	});

	it('adds the configured issue and updates its grid status', async () => {
		mockAddToCollection.mockResolvedValue(makeEntry());
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		const firstCell = screen.getAllByTestId('series-status-cell')[0];
		expect(firstCell).toHaveAttribute('data-status', 'missing');
		await user.click(firstCell);
		await user.type(screen.getByTestId('notes-textarea'), 'Signierte Ausgabe');
		await user.click(screen.getByTestId('save-button'));

		await waitFor(() => {
			expect(mockAddToCollection).toHaveBeenCalledWith({
				issue_id: 100,
				condition_grade: 'Z2',
				status: 'owned',
				notes: 'Signierte Ausgabe'
			});
		});
		expect(firstCell).toHaveAttribute('data-status', 'owned');
		expect(await screen.findByTestId('toast')).toHaveTextContent('Heft #1 hinzugefügt');
	});

	it('edits an existing entry from the grid', async () => {
		const existingEntry = makeEntry({ notes: 'Alt' });
		const updatedEntry = makeEntry({ condition_grade: 'Z4', status: 'wanted', notes: 'Neu' });
		mockFetchAllCollectionEntries.mockResolvedValue([existingEntry]);
		mockUpdateCollectionEntry.mockResolvedValue(updatedEntry);
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		expect(screen.getByTestId('save-button')).toHaveTextContent('Speichern');
		await user.click(screen.getByTestId('condition-chip-Z4'));
		await user.click(screen.getByTestId('status-wanted'));
		await user.clear(screen.getByTestId('notes-textarea'));
		await user.type(screen.getByTestId('notes-textarea'), 'Neu');
		await user.click(screen.getByTestId('save-button'));
		await user.click(screen.getByRole('button', { name: 'Speichern und Fotos löschen' }));

		await waitFor(() =>
			expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(10, {
				condition_grade: 'Z4',
				status: 'wanted',
				notes: 'Neu'
			})
		);
		expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute('data-status', 'wanted');
	});

	it('selects another existing copy and can start an additional one', async () => {
		const firstEntry = makeEntry();
		const secondEntry = makeEntry({ id: 11, copy_number: 2, notes: 'Variantcover 2024' });
		mockFetchAllCollectionEntries.mockResolvedValue([firstEntry, secondEntry]);
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByRole('button', { name: /Exemplar 2/ }));
		expect(screen.getByTestId('notes-textarea')).toHaveValue('Variantcover 2024');

		await user.click(screen.getByTestId('add-copy-button'));
		expect(screen.getByTestId('save-button')).toHaveTextContent('Hinzufügen');
		expect(screen.getByTestId('notes-textarea')).toHaveValue('');
	});

	it('shows and moves a copy of another edition at the issue of the main edition', async () => {
		const copy = sinclairEntry(10, secondSkulls);
		mockFetchAllSeriesIssues.mockResolvedValue([firstSkulls, firstDragons]);
		mockFetchAllCollectionEntries.mockResolvedValue([copy]);
		mockUpdateCollectionEntry.mockResolvedValue(sinclairEntry(10, thirdSkulls));
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		const [skulls, dragons] = screen.getAllByTestId('series-status-cell');
		expect(skulls).toHaveAttribute('data-status', 'other_edition');
		expect(dragons).toHaveAttribute('data-status', 'missing');
		await user.click(skulls);
		// The issue itself is not there yet, so the sheet offers a new copy besides the other one.
		expect(screen.getByTestId('save-button')).toHaveTextContent('Hinzufügen');
		expect(screen.getByTestId('edition-entry-option')).toHaveTextContent('Band 12 · Exemplar 1');
		await user.click(screen.getByTestId('edition-entry-option'));
		await user.selectOptions(screen.getByTestId('edition-select'), '3. Auflage, Band 7');
		await user.click(screen.getByTestId('save-button'));

		expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(
			10,
			expect.objectContaining({ issue_id: thirdSkulls.id, edition_specified: true })
		);
		await waitFor(() =>
			expect(screen.getByTestId('toast')).toHaveTextContent('Heft #7 aktualisiert')
		);
		expect(skulls).toHaveAttribute('data-status', 'other_edition');
	});

	it('keeps the series and the edition in the address', async () => {
		mockFetchSeries.mockResolvedValue([sinclair]);
		mockFetchAllSeriesIssues.mockImplementation(async (_slug: string, edition?: string) =>
			edition === '2' ? [secondSkulls, secondDouble] : [firstSkulls, firstDragons]
		);
		mockFetchAllCollectionEntries.mockResolvedValue([sinclairEntry(10, secondSkulls)]);
		setTestURL('/collection/add?series=john-sinclair&edition=2');
		render(AddPage);

		await waitFor(() => expect(screen.getAllByTestId('series-status-cell')).toHaveLength(2));
		expect(mockFetchAllSeriesIssues).toHaveBeenCalledExactlyOnceWith('john-sinclair', '2');
		expect(document.title).toContain('John Sinclair, 2. Auflage');
		expect(screen.getByRole('link', { name: '2. Auflage' })).toHaveAttribute('aria-current');
		expect(screen.getByTestId('edition-hint')).toHaveTextContent('2. Auflage (grüner Rand)');
		expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute('data-status', 'owned');

		const main = screen.getByRole('link', { name: '1. Auflage' });
		expect(main).toHaveAttribute('href', '/collection/add?series=john-sinclair');
		setTestURL(main.getAttribute('href')!);
		await waitFor(() =>
			expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute(
				'data-status',
				'other_edition'
			)
		);
		expect(mockFetchAllSeriesIssues).toHaveBeenLastCalledWith('john-sinclair', undefined);
	});

	it('shows only the issues of the edition that was chosen last', async () => {
		const late = Promise.withResolvers<unknown[]>();
		mockFetchSeries.mockResolvedValue([sinclair]);
		mockFetchAllSeriesIssues.mockImplementation((_slug: string, edition?: string) =>
			edition === '2' ? late.promise : Promise.resolve([firstSkulls])
		);
		setTestURL('/collection/add?series=john-sinclair&edition=2');
		render(AddPage);
		await waitFor(() => expect(mockFetchAllSeriesIssues).toHaveBeenCalledOnce());

		setTestURL('/collection/add?series=john-sinclair');
		await waitFor(() => expect(screen.getAllByTestId('series-status-cell')).toHaveLength(1));
		late.resolve([secondSkulls, secondDouble]);
		await settle();

		expect(screen.getAllByTestId('series-status-cell')).toHaveLength(1);
	});

	it('explains an unknown series, an unknown edition and an edition without issues', async () => {
		mockFetchSeries.mockResolvedValue([sinclair]);
		mockFetchAllSeriesIssues.mockResolvedValue([]);
		setTestURL('/collection/add?series=unknown');
		render(AddPage);
		expect(await screen.findByTestId('series-unknown')).toHaveTextContent('nicht verfügbar');
		expect(screen.getByTestId('series-selector')).toBeInTheDocument();

		setTestURL('/collection/add?series=john-sinclair&edition=9');
		expect(await screen.findByTestId('edition-unknown')).toHaveTextContent('nicht verfügbar');
		expect(mockFetchAllSeriesIssues).not.toHaveBeenCalled();
		expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
		expect(screen.getByRole('link', { name: '1. Auflage anzeigen' })).toHaveAttribute(
			'href',
			'/collection/add?series=john-sinclair'
		);

		setTestURL('/collection/add?series=john-sinclair&edition=3');
		expect(await screen.findByTestId('empty-state')).toHaveTextContent(
			'Für die Ausgabe „3. Auflage“ sind noch keine Hefte verfügbar.'
		);
	});

	it('keeps unrelated entries while updating and replaces an active toast', async () => {
		const firstEntry = makeEntry();
		const secondEntry = makeEntry({ id: 11, issue_id: 101, issue_number: 2 });
		const updatedEntry = makeEntry({ notes: 'Aktualisiert' });
		mockFetchAllCollectionEntries.mockResolvedValue([firstEntry, secondEntry]);
		mockUpdateCollectionEntry.mockResolvedValue(updatedEntry);
		const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
		const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('save-button'));
		await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent('aktualisiert'));

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('save-button'));
		await waitFor(() => expect(mockUpdateCollectionEntry).toHaveBeenCalledTimes(2));
		expect(clearTimeoutSpy).toHaveBeenCalled();
		expect(screen.getAllByTestId('series-status-cell')[1]).toHaveAttribute('data-status', 'owned');

		const toastTimer = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 2500);
		expect(toastTimer).toBeDefined();
		(toastTimer?.[0] as () => void)();
		await tick();
		expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
	});

	it('shows the result of a synchronisation without closing the details', async () => {
		mockFetchAllCollectionEntries.mockResolvedValue([]);
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);
		const [first, second] = screen.getAllByTestId('series-status-cell');
		await user.click(second);
		await user.type(screen.getByTestId('notes-textarea'), 'Noch nicht gespeichert');

		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		testOfflineStatus.collectionRevision++;

		await waitFor(() => expect(first).toHaveAttribute('data-status', 'owned'));
		expect(first).toBeInTheDocument();
		expect(screen.getByTestId('notes-textarea')).toHaveValue('Noch nicht gespeichert');
		expect(mockFetchAllSeriesIssues).toHaveBeenCalledOnce();

		// A failed update leaves everything as it was.
		mockFetchAllCollectionEntries.mockRejectedValueOnce(new Error('Unavailable'));
		testOfflineStatus.collectionRevision++;
		await settle();
		expect(first).toHaveAttribute('data-status', 'owned');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('ignores synchronised entries of a series that was left in the meantime', async () => {
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);
		const late = Promise.withResolvers<unknown>();
		mockFetchAllCollectionEntries.mockReturnValueOnce(late.promise);
		testOfflineStatus.collectionRevision++;
		await waitFor(() => expect(mockFetchAllCollectionEntries).toHaveBeenCalledTimes(2));

		setTestURL('/collection/add?series=perry-rhodan');
		await waitFor(() => expect(mockFetchAllCollectionEntries).toHaveBeenCalledTimes(3));
		// The remaining pages of the other series are not requested any more.
		const signals = mockFetchAllCollectionEntries.mock.calls.map(([, signal]) => signal.aborted);
		expect(signals).toEqual([true, true, false]);
		await waitFor(() => expect(screen.getAllByTestId('series-status-cell')).toHaveLength(2));
		late.resolve([makeEntry()]);
		await settle();

		expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute(
			'data-status',
			'missing'
		);
	});

	it('ignores the aborted request of a series that was left in the meantime', async () => {
		const aborted = Promise.withResolvers<unknown>();
		mockFetchAllCollectionEntries.mockReturnValueOnce(aborted.promise);
		setTestURL('/collection/add?series=maddrax');
		render(AddPage);
		await waitFor(() => expect(mockFetchAllCollectionEntries).toHaveBeenCalledOnce());

		setTestURL('/collection/add?series=perry-rhodan');
		await waitFor(() => expect(screen.getAllByTestId('series-status-cell')).toHaveLength(2));
		aborted.reject(new DOMException('Aborted', 'AbortError'));
		await settle();

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getAllByTestId('series-status-cell')).toHaveLength(2);
	});

	it('loads no entries after a synchronisation without a chosen series', async () => {
		render(AddPage);
		await screen.findAllByTestId('series-card');

		testOfflineStatus.collectionRevision++;
		await settle();

		expect(mockFetchAllCollectionEntries).not.toHaveBeenCalled();
		expect(screen.getAllByTestId('series-card')).not.toHaveLength(0);
	});

	it('loads the grid again when a synchronisation ends before it is complete', async () => {
		const outdated = Promise.withResolvers<unknown>();
		mockFetchAllCollectionEntries.mockReturnValueOnce(outdated.promise);
		setTestURL('/collection/add?series=maddrax');
		render(AddPage);
		await waitFor(() => expect(mockFetchAllCollectionEntries).toHaveBeenCalledOnce());

		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		testOfflineStatus.collectionRevision++;

		const [first] = await screen.findAllByTestId('series-status-cell');
		outdated.resolve([]);
		await settle();
		expect(first).toHaveAttribute('data-status', 'owned');
	});

	it('does not lose an added issue to an older answer', async () => {
		mockAddToCollection.mockResolvedValue(makeEntry());
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);
		const outdated = Promise.withResolvers<unknown>();
		mockFetchAllCollectionEntries.mockReturnValueOnce(outdated.promise);
		testOfflineStatus.collectionRevision++;
		await waitFor(() => expect(mockFetchAllCollectionEntries).toHaveBeenCalledTimes(2));

		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		const [first] = screen.getAllByTestId('series-status-cell');
		await user.click(first);
		await user.click(screen.getByTestId('save-button'));
		await waitFor(() => expect(first).toHaveAttribute('data-status', 'owned'));
		outdated.resolve([]);
		await settle();

		expect(first).toHaveAttribute('data-status', 'owned');
	});

	it('replaces the temporary entry that was confirmed while saving', async () => {
		const send = async (mutations: Record<string, unknown>[]) => ({
			results: mutations.map(({ mutation_id }) => ({
				mutation_id: String(mutation_id),
				status: 'applied' as const,
				entry: { ...offlineEntry, id: 99 },
				error: null,
				code: null
			}))
		});
		await replaceOfflineSnapshot(offlineSnapshot(1, []));
		const { entry: temporary } = await queueCollectionCreate(1, { issue_id: offlineIssue.id });
		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry({ id: temporary.id })]);
		mockUpdateCollectionEntry.mockImplementation(async () => {
			await synchronizeCollection(1, send);
			return makeEntry({ id: 99, status: 'wanted' });
		});
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);
		const [first] = screen.getAllByTestId('series-status-cell');

		await user.click(first);
		await user.click(screen.getByTestId('save-button'));

		await waitFor(() => expect(first).toHaveAttribute('data-status', 'wanted'));
	});

	it('removes an existing entry only through the explicit delete action', async () => {
		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		const firstCell = screen.getAllByTestId('series-status-cell')[0];
		await user.click(firstCell);
		expect(mockDeleteCollectionEntry).not.toHaveBeenCalled();
		await user.click(screen.getByTestId('delete-button'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() => expect(mockDeleteCollectionEntry).toHaveBeenCalledWith(10));
		expect(firstCell).toHaveAttribute('data-status', 'missing');
		expect(await screen.findByTestId('toast')).toHaveTextContent('Heft #1 entfernt');
	});

	it('adds one copy on a double click', async () => {
		mockAddToCollection.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			return makeEntry({ id: -1 });
		});
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.dblClick(screen.getByTestId('save-button'));

		await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument());
		expect(mockAddToCollection).toHaveBeenCalledOnce();
		// A hidden page does not announce anything, so the message waits for the sheet.
		expect(screen.getByTestId('toast')).toHaveTextContent('Heft #1 hinzugefügt');
	});

	it('keeps the detail sheet open and reports save failures', async () => {
		mockAddToCollection.mockRejectedValue(new Error('Add failed'));
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('save-button'));

		await waitFor(() =>
			expect(screen.getByTestId('sheet-error')).toHaveTextContent(
				'Der Eintrag konnte nicht gespeichert werden.'
			)
		);
		expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
	});

	it('uses the fallback message for an untyped save failure', async () => {
		mockAddToCollection.mockRejectedValue('untyped failure');
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('save-button'));

		await waitFor(() =>
			expect(screen.getByTestId('sheet-error')).toHaveTextContent(
				'Der Eintrag konnte nicht gespeichert werden.'
			)
		);
	});

	it('keeps the entry and reports delete failures', async () => {
		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		mockDeleteCollectionEntry.mockRejectedValue(new Error('Delete failed'));
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('delete-button'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
			)
		);
		expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute('data-status', 'owned');
	});

	it('uses the fallback message for an untyped delete failure', async () => {
		mockFetchAllCollectionEntries.mockResolvedValue([makeEntry()]);
		mockDeleteCollectionEntry.mockRejectedValue('untyped failure');
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		await user.click(screen.getByTestId('delete-button'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
			)
		);
	});

	it('restores focus to the selected grid cell after closing details', async () => {
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		const firstCell = screen.getAllByTestId('series-status-cell')[0];
		await user.click(firstCell);
		expect(firstCell).not.toHaveFocus();
		await clickBeside(screen.getByTestId('issue-detail-sheet'));

		await waitFor(() => expect(firstCell).toHaveFocus());
	});

	it('returns to the series selection', async () => {
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		await user.click(screen.getByTestId('back-button'));

		expect(screen.getByTestId('add-title')).toHaveTextContent('Heft hinzufügen');
		expect(screen.getByTestId('series-selector')).toBeInTheDocument();
	});

	it('redirects unauthenticated users to login', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: false });
		window.history.replaceState({}, '', '/collection/add?series=maddrax');

		render(AddPage);

		await waitFor(() =>
			expect(goto).toHaveBeenCalledWith('/login?return_to=%2Fcollection%2Fadd%3Fseries%3Dmaddrax', {
				replace: true
			})
		);
		window.history.replaceState({}, '', '/');
	});

	it('waits for authentication to finish before loading or redirecting', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: true });

		render(AddPage);

		expect(goto).not.toHaveBeenCalled();
		expect(mockFetchSeries).not.toHaveBeenCalled();
		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Serien …');
	});

	it('shows issue loading errors and an empty series state', async () => {
		mockFetchAllSeriesIssues.mockRejectedValueOnce(new Error('Failed to load issues'));
		const errorView = render(AddPage);
		let user = userEvent.setup();
		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument()
		);
		await user.click(screen.getAllByTestId('series-card')[0]);
		await waitFor(() =>
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Hefte konnten nicht geladen werden.'
			)
		);
		errorView.unmount();

		setTestURL('/collection/add');
		mockFetchAllSeriesIssues.mockResolvedValueOnce([]);
		render(AddPage);
		user = userEvent.setup();
		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument()
		);
		await user.click(screen.getAllByTestId('series-card')[0]);
		await waitFor(() =>
			expect(screen.getByTestId('empty-state')).toHaveTextContent('Keine Hefte in dieser Serie.')
		);
	});

	it('uses the fallback message for an untyped issue loading failure', async () => {
		mockFetchAllSeriesIssues.mockRejectedValue('untyped failure');
		render(AddPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Maddrax' })).toBeInTheDocument()
		);
		await user.click(screen.getAllByTestId('series-card')[0]);

		await waitFor(() =>
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Hefte konnten nicht geladen werden.'
			)
		);
	});

	it('marks an issue as read without adding it and updates the progress immediately', async () => {
		mockReading.fetchReadNovelIds.mockResolvedValue(new Set([10101]));
		mockReading.fetchReadingProgress.mockResolvedValue([
			readingProgress({ published_count: 2, progress_percent: 50 }),
			readingProgress({
				series_id: 2,
				series_name: 'Perry Rhodan',
				read_count: 0,
				published_count: 0,
				progress_percent: null
			})
		]);
		mockReading.setReadingStatus.mockResolvedValue({
			...readingStatus(10001, 'read'),
			// The other series reprints the novel.
			series_progress: [
				readingProgress({ read_count: 2, published_count: 2, progress_percent: 100 }),
				readingProgress({ series_id: 2, series_name: 'Perry Rhodan' })
			]
		});
		render(AddPage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getAllByTestId('series-card-reading')).toHaveLength(2));
		expect(screen.getAllByTestId('series-card-reading')[0]).toHaveTextContent(
			'1 von 2 gelesen (50.0%)'
		);
		expect(screen.getAllByTestId('series-card-reading')[1]).toHaveTextContent(
			'Noch keine erschienenen Romane bekannt'
		);
		await selectMaddrax(user);

		expect(mockReading.fetchReadNovelIds).toHaveBeenCalledWith('maddrax');
		const [first, second] = screen.getAllByTestId('series-status-cell');
		await waitFor(() => expect(second).toHaveAttribute('data-read', 'true'));
		expect(first).toHaveAttribute('data-read', 'false');

		await user.click(first);
		await user.click(screen.getByRole('switch', { name: 'Gelesen' }));

		await waitFor(() => expect(first).toHaveAttribute('data-read', 'true'));
		expect(screen.getByRole('switch', { name: 'Gelesen' })).toBeChecked();
		expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
		expect(first).toHaveAttribute('data-status', 'missing');
		expect(mockReading.setReadingStatus).toHaveBeenCalledWith(10001, 'read');
		expect(mockAddToCollection).not.toHaveBeenCalled();

		await user.click(screen.getByTestId('back-button'));
		const [maddrax, perryRhodan] = screen.getAllByTestId('series-card-reading');
		expect(maddrax).toHaveTextContent('2 von 2 gelesen (100.0%)');
		expect(perryRhodan).toHaveTextContent('1 von 4 gelesen (25.0%)');
	});

	it('keeps the collection grid usable when reading data cannot be loaded', async () => {
		mockReading.fetchReadNovelIds.mockRejectedValue(new Error('offline'));
		mockReading.fetchReadingProgress.mockRejectedValue(new Error('offline'));
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);

		expect(screen.queryByTestId('legend-read')).not.toBeInTheDocument();
		await user.click(screen.getAllByTestId('series-status-cell')[0]);
		expect(screen.getByRole('switch', { name: 'Gelesen' })).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect(screen.getByTestId('save-button')).toBeEnabled();
	});

	it('ignores read issues of a series that was left in the meantime', async () => {
		const lateIds = Promise.withResolvers<Set<number>>();
		mockReading.fetchReadNovelIds.mockImplementation((slug: string) =>
			slug === 'maddrax' ? lateIds.promise : Promise.resolve(new Set([10001]))
		);
		render(AddPage);
		const user = userEvent.setup();
		await selectMaddrax(user);
		await user.click(screen.getByTestId('back-button'));
		await user.click(screen.getAllByTestId('series-card')[1]);
		await waitFor(() =>
			expect(screen.getAllByTestId('series-status-cell')[0]).toHaveAttribute('data-read', 'true')
		);

		lateIds.resolve(new Set([10101]));
		await settle();

		const [first, second] = screen.getAllByTestId('series-status-cell');
		expect(first).toHaveAttribute('data-read', 'true');
		expect(second).toHaveAttribute('data-read', 'false');
	});
});
