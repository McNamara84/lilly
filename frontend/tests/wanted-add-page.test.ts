import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { setTestURL } from '../test-support/navigation.svelte.js';
import WantedAddPage from '../src/routes/trades/wanted/add/+page.svelte';
import { secondDouble, secondSkulls, sinclair } from './fixtures/editions';

const mocks = vi.hoisted(() => ({
	getAuthState: vi.fn(),
	fetchSeries: vi.fn(),
	fetchWantedCandidates: vi.fn(),
	addWantedBulk: vi.fn()
}));

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mocks.getAuthState()
}));

vi.mock('#lib/api/series.js', () => ({
	fetchSeries: (...args: unknown[]) => mocks.fetchSeries(...args)
}));

vi.mock('#lib/api/trades.js', () => ({
	fetchWantedCandidates: (...args: unknown[]) => mocks.fetchWantedCandidates(...args),
	addWantedBulk: (...args: unknown[]) => mocks.addWantedBulk(...args)
}));

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

vi.mock('$app/navigation', () => ({ goto: vi.fn((path: string) => setTestURL(path)) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const series = {
	id: 1,
	name: 'Maddrax',
	slug: 'maddrax',
	publisher: 'Bastei',
	genre: null,
	frequency: null,
	total_issues: 2,
	status: 'ongoing',
	active: true,
	source_url: null
};

const secondSeries = {
	...series,
	id: 2,
	name: 'John Sinclair',
	slug: 'john-sinclair'
};

const newCandidate = {
	issue_id: 1,
	issue_number: 1,
	title: 'Neuer Wunsch',
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	is_wanted: false,
	wanted_entry_id: null
};

const existingCandidate = {
	...newCandidate,
	issue_id: 2,
	issue_number: 2,
	title: 'Bereits gesucht',
	is_wanted: true,
	wanted_entry_id: 22
};

function authenticatedState() {
	return {
		isAuthenticated: true,
		isLoading: false,
		user: {
			id: 1,
			email: 'collector@example.com',
			display_name: 'Sammler',
			email_verified: true,
			role: 'user' as const
		}
	};
}

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>((complete) => {
		resolve = complete;
	});
	return { promise, resolve };
}

describe('Wanted add page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		setTestURL('/trades/wanted/add');
		mocks.getAuthState.mockReturnValue(authenticatedState());
		mocks.fetchSeries.mockResolvedValue([series]);
		mocks.fetchWantedCandidates.mockResolvedValue({
			data: [newCandidate, existingCandidate],
			page: 1,
			per_page: 50,
			total: 2
		});
		mocks.addWantedBulk.mockResolvedValue({
			created: [{ issue_id: 1, entry_id: 11 }],
			unchanged: [],
			rejected: []
		});
	});

	it('loads series, requires a selection and shows wanted state per candidate', async () => {
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		expect(mocks.fetchWantedCandidates).not.toHaveBeenCalled();

		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');

		await waitFor(() => expect(screen.getAllByTestId('candidate-item')).toHaveLength(2));
		expect(mocks.fetchWantedCandidates).toHaveBeenCalledWith(
			{
				series_slug: 'maddrax',
				q: undefined,
				page: 1,
				per_page: 50
			},
			expect.any(AbortSignal)
		);
		expect(screen.getByRole('checkbox', { name: /Bereits gesucht/ })).toBeDisabled();
		expect(screen.getByText('Bereits auf der Wunschliste')).toBeInTheDocument();
	});

	it('clears candidates and selection when the series is deselected', async () => {
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(screen.getByTestId('candidate-list')).toBeInTheDocument());
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));

		await user.selectOptions(screen.getByLabelText('Serie'), '');

		expect(screen.queryByTestId('candidate-list')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Suchen' })).toBeDisabled();
		expect(mocks.fetchWantedCandidates).toHaveBeenCalledOnce();
	});

	it('ignores an older candidate response after selecting a different series', async () => {
		const firstRequest = deferred<{
			data: Array<typeof newCandidate>;
			page: number;
			per_page: number;
			total: number;
		}>();
		const secondRequest = deferred<{
			data: Array<typeof newCandidate>;
			page: number;
			per_page: number;
			total: number;
		}>();
		const secondCandidate = {
			...newCandidate,
			issue_id: 9,
			issue_number: 9,
			title: 'Aktuelle Auswahl',
			series_id: 2,
			series_name: 'John Sinclair',
			series_slug: 'john-sinclair'
		};
		mocks.fetchSeries.mockResolvedValueOnce([series, secondSeries]);
		mocks.fetchWantedCandidates
			.mockReturnValueOnce(firstRequest.promise)
			.mockReturnValueOnce(secondRequest.promise);
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(mocks.fetchWantedCandidates).toHaveBeenCalledTimes(1));
		const firstSignal = mocks.fetchWantedCandidates.mock.calls[0][1] as AbortSignal;

		await user.selectOptions(screen.getByLabelText('Serie'), 'john-sinclair');
		await waitFor(() => expect(mocks.fetchWantedCandidates).toHaveBeenCalledTimes(2));
		expect(firstSignal.aborted).toBe(true);

		firstRequest.resolve({ data: [newCandidate], page: 1, per_page: 50, total: 1 });
		await firstRequest.promise;
		expect(screen.queryByText('Neuer Wunsch')).not.toBeInTheDocument();

		secondRequest.resolve({ data: [secondCandidate], page: 1, per_page: 50, total: 1 });
		await waitFor(() => expect(screen.getByText('Aktuelle Auswahl')).toBeInTheDocument());
		expect(screen.getByLabelText('Serie')).toHaveValue('john-sinclair');
	});

	it('does not repopulate candidates when a series is deselected during loading', async () => {
		const pending = deferred<{
			data: Array<typeof newCandidate>;
			page: number;
			per_page: number;
			total: number;
		}>();
		mocks.fetchWantedCandidates.mockReturnValueOnce(pending.promise);
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(mocks.fetchWantedCandidates).toHaveBeenCalledOnce());
		const signal = mocks.fetchWantedCandidates.mock.calls[0][1] as AbortSignal;

		await user.selectOptions(screen.getByLabelText('Serie'), '');
		expect(signal.aborted).toBe(true);
		pending.resolve({ data: [newCandidate], page: 1, per_page: 50, total: 1 });
		await pending.promise;

		expect(screen.queryByTestId('candidate-list')).not.toBeInTheDocument();
		expect(screen.queryByText('Neuer Wunsch')).not.toBeInTheDocument();
	});

	it('adds an individual candidate and marks it as already wanted', async () => {
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeEnabled()
		);
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));
		await user.click(screen.getByTestId('add-selection'));

		await waitFor(() => expect(mocks.addWantedBulk).toHaveBeenCalledWith([1], false));
		expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeDisabled();
		expect(screen.getByTestId('selection-message')).toHaveTextContent(/^1 Heft hinzugefügt\.$/);
	});

	it('shows the saving state and handles an idempotent unchanged result', async () => {
		const pending = deferred<{
			created: never[];
			unchanged: Array<{ issue_id: number; entry_id: number }>;
			rejected: never[];
		}>();
		mocks.addWantedBulk.mockReturnValueOnce(pending.promise);
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeEnabled()
		);
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));
		await user.click(screen.getByTestId('add-selection'));

		expect(screen.getByTestId('add-selection')).toHaveTextContent('Speichere …');
		expect(screen.getByTestId('add-selection')).toBeDisabled();
		pending.resolve({
			created: [],
			unchanged: [{ issue_id: 1, entry_id: 11 }],
			rejected: []
		});

		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeDisabled()
		);
		expect(screen.getByTestId('selection-message')).toHaveTextContent(
			/^1 Heft bereits vorhanden\.$/
		);
	});

	it('selects and deselects all available candidates on the current page', async () => {
		mocks.fetchWantedCandidates.mockResolvedValue({
			data: [newCandidate, { ...newCandidate, issue_id: 3, issue_number: 3, title: 'Dritter' }],
			page: 1,
			per_page: 50,
			total: 2
		});
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
		await user.click(screen.getByTestId('toggle-all'));
		expect(screen.getByTestId('add-selection')).toHaveTextContent('2 ausgewählte hinzufügen');

		await user.click(screen.getByTestId('toggle-all'));
		expect(screen.getByTestId('add-selection')).toBeDisabled();
	});

	it('keeps bulk selection empty when all visible candidates are already wanted', async () => {
		mocks.fetchWantedCandidates.mockResolvedValue({
			data: [existingCandidate],
			page: 1,
			per_page: 50,
			total: 1
		});
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(screen.getByTestId('toggle-all')).toBeInTheDocument());
		await user.click(screen.getByTestId('toggle-all'));

		expect(screen.getByTestId('add-selection')).toBeDisabled();
		expect(mocks.addWantedBulk).not.toHaveBeenCalled();
	});

	it('searches candidates and resets to the first page', async () => {
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(screen.getByTestId('candidate-list')).toBeInTheDocument());
		await user.type(screen.getByLabelText('Titel oder Autor'), '  Zybell  ');
		await user.click(screen.getByRole('button', { name: 'Suchen' }));

		await waitFor(() =>
			expect(mocks.fetchWantedCandidates).toHaveBeenLastCalledWith(
				{
					series_slug: 'maddrax',
					q: 'Zybell',
					page: 1,
					per_page: 50
				},
				expect.any(AbortSignal)
			)
		);
	});

	it('loads the next and previous candidate pages', async () => {
		mocks.fetchWantedCandidates
			.mockResolvedValueOnce({ data: [newCandidate], page: 1, per_page: 50, total: 51 })
			.mockResolvedValueOnce({
				data: [{ ...newCandidate, issue_id: 51, issue_number: 51, title: 'Seite 2' }],
				page: 2,
				per_page: 50,
				total: 51
			})
			.mockResolvedValueOnce({ data: [newCandidate], page: 1, per_page: 50, total: 51 });
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() => expect(screen.getByRole('button', { name: 'Weiter' })).toBeEnabled());
		await user.click(screen.getByRole('button', { name: 'Weiter' }));

		await waitFor(() => expect(screen.getByText('Seite 2')).toBeInTheDocument());
		expect(mocks.fetchWantedCandidates).toHaveBeenLastCalledWith(
			{
				series_slug: 'maddrax',
				q: undefined,
				page: 2,
				per_page: 50
			},
			expect.any(AbortSignal)
		);
		await user.click(screen.getByRole('button', { name: 'Zurück' }));

		await waitFor(() => expect(screen.getByText('Neuer Wunsch')).toBeInTheDocument());
		expect(mocks.fetchWantedCandidates).toHaveBeenLastCalledWith(
			{
				series_slug: 'maddrax',
				q: undefined,
				page: 1,
				per_page: 50
			},
			expect.any(AbortSignal)
		);
	});

	it('shows an empty result for a selected series', async () => {
		mocks.fetchWantedCandidates.mockResolvedValueOnce({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');

		await waitFor(() => expect(screen.getByTestId('candidates-empty')).toBeInTheDocument());
	});

	it.each([
		[new UserError('Kandidatenfehler'), 'Kandidatenfehler'],
		['untyped failure', 'Die fehlenden Hefte konnten nicht geladen werden.']
	])('reports candidate loading failures from %s', async (cause, expectedMessage) => {
		mocks.fetchWantedCandidates.mockRejectedValueOnce(cause);
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(expectedMessage));
	});

	it('removes concurrently owned rejections from the candidate list', async () => {
		mocks.addWantedBulk.mockResolvedValue({
			created: [],
			unchanged: [],
			rejected: [{ issue_id: 1, reason: 'already_owned' }]
		});
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeEnabled()
		);
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));
		await user.click(screen.getByTestId('add-selection'));

		await waitFor(() => expect(screen.queryByText('Neuer Wunsch')).not.toBeInTheDocument());
		expect(screen.getByText('1 Heft abgelehnt.')).toBeInTheDocument();
	});

	it('shows loading, empty and error states', async () => {
		mocks.fetchSeries.mockResolvedValueOnce([]);
		const empty = render(WantedAddPage);
		await waitFor(() => expect(screen.getByTestId('series-empty')).toBeInTheDocument());
		empty.unmount();

		mocks.fetchSeries.mockRejectedValueOnce(new UserError('Serienfehler'));
		render(WantedAddPage);
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Serienfehler'));
	});

	it('uses the fallback message for an untyped series failure', async () => {
		mocks.fetchSeries.mockRejectedValueOnce('untyped failure');
		render(WantedAddPage);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Serien konnten nicht geladen werden.'
			)
		);
	});

	describe('after adding the selection', () => {
		const three = [1, 2, 3].map((id) => ({
			...newCandidate,
			issue_id: id,
			issue_number: id,
			title: `Heft ${id}`
		}));
		const entries = (...ids: number[]) => ids.map((id) => ({ issue_id: id, entry_id: id * 11 }));
		const rejections = (...ids: number[]) =>
			ids.map((id) => ({ issue_id: id, reason: 'already_owned' }));

		async function addAll() {
			mocks.fetchSeries.mockResolvedValue([series, secondSeries]);
			mocks.fetchWantedCandidates.mockResolvedValue({
				data: three,
				page: 1,
				per_page: 50,
				total: 51
			});
			render(WantedAddPage);
			await userEvent.selectOptions(await screen.findByLabelText('Serie'), 'maddrax');
			await userEvent.click(await screen.findByTestId('toggle-all'));
			await userEvent.click(screen.getByTestId('add-selection'));
		}

		it.each([
			[
				{
					created: Array.from({ length: 48 }, () => entries(1)[0]),
					unchanged: entries(2, 2),
					rejected: rejections(3)
				},
				'48 Hefte hinzugefügt, 2 bereits vorhanden, 1 abgelehnt.'
			],
			[
				{ created: entries(1, 2), unchanged: [], rejected: rejections(3) },
				'2 Hefte hinzugefügt, 1 abgelehnt.'
			],
			[
				{ created: [], unchanged: entries(1, 2), rejected: rejections(3) },
				'2 Hefte bereits vorhanden, 1 abgelehnt.'
			]
		])('counts the results %#', async (result, text) => {
			mocks.addWantedBulk.mockResolvedValue(result);
			await addAll();
			const message = await screen.findByTestId('selection-message');
			expect(message.textContent?.trim()).toBe(text);
			expect(screen.getByTestId('add-selection')).toAppearBefore(message);
			expect(message).toAppearBefore(screen.getByTestId('candidate-list'));
		});

		it('still tells that everything was rejected when the list is empty', async () => {
			mocks.addWantedBulk.mockResolvedValue({
				created: [],
				unchanged: [],
				rejected: rejections(1, 2, 3)
			});
			await addAll();
			expect(await screen.findByRole('alert')).toHaveTextContent('3 Hefte abgelehnt.');
			expect(screen.queryByTestId('candidate-list')).not.toBeInTheDocument();
		});

		it.each(['series', 'page', 'search'])('forgets the result with another %s', async (change) => {
			await addAll();
			await screen.findByTestId('selection-message');
			if (change === 'series')
				await userEvent.selectOptions(screen.getByLabelText('Serie'), 'john-sinclair');
			else
				await userEvent.click(
					screen.getByRole('button', { name: change === 'page' ? 'Weiter' : 'Suchen' })
				);
			expect(screen.queryByTestId('selection-message')).not.toBeInTheDocument();
		});

		it.each(['success', 'failure'])('says nothing about a list that was left (%s)', async (end) => {
			const late = Promise.withResolvers<unknown>();
			mocks.addWantedBulk.mockReturnValue(late.promise);
			await addAll();
			await userEvent.selectOptions(screen.getByLabelText('Serie'), 'john-sinclair');
			const next = await screen.findByRole('checkbox', { name: /Heft 1/ });
			await userEvent.click(next);

			if (end === 'success') late.resolve({ created: [], unchanged: [], rejected: [] });
			else late.reject(new Error('late'));
			await waitFor(() => expect(screen.getByTestId('add-selection')).toBeEnabled());
			expect(screen.queryByTestId('selection-message')).not.toBeInTheDocument();
			expect(next).toBeChecked();
		});
	});

	it('keeps the selection when bulk persistence fails', async () => {
		mocks.addWantedBulk.mockRejectedValueOnce(new UserError('Speicherfehler'));
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeEnabled()
		);
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));
		await user.click(screen.getByTestId('add-selection'));

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Speicherfehler'));
		expect(screen.getByTestId('add-selection')).toHaveTextContent('1 ausgewählte hinzufügen');
	});

	it('uses the fallback message for an untyped bulk persistence failure', async () => {
		mocks.addWantedBulk.mockRejectedValueOnce('untyped failure');
		render(WantedAddPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('series-select')).toBeInTheDocument());
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		await waitFor(() =>
			expect(screen.getByRole('checkbox', { name: /Neuer Wunsch/ })).toBeEnabled()
		);
		await user.click(screen.getByRole('checkbox', { name: /Neuer Wunsch/ }));
		await user.click(screen.getByTestId('add-selection'));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Wünsche konnten nicht gespeichert werden.'
			)
		);
		expect(screen.getByTestId('add-selection')).toHaveTextContent('1 ausgewählte hinzufügen');
	});

	describe('with several editions', () => {
		const candidate = (from: typeof secondSkulls) => ({
			...newCandidate,
			issue_id: from.id,
			edition: from.edition,
			issue_number: from.issue_number,
			issue_number_end: from.issue_number_end,
			title: from.title,
			series_name: sinclair.name
		});

		beforeEach(() => {
			mocks.fetchSeries.mockResolvedValue([sinclair]);
			mocks.fetchWantedCandidates.mockResolvedValue({
				data: [candidate(secondSkulls), candidate(secondDouble)],
				page: 1,
				per_page: 50,
				total: 2
			});
			mocks.addWantedBulk.mockResolvedValue({ created: [], unchanged: [], rejected: [] });
		});

		it('starts with wishes for any edition', async () => {
			setTestURL('/trades/wanted/add?series=john-sinclair');
			render(WantedAddPage);
			const user = userEvent.setup();

			await user.click(await screen.findByTestId('toggle-all'));
			await user.click(screen.getByTestId('add-selection'));

			expect(screen.getByLabelText('Serie')).toHaveValue('john-sinclair');
			expect(screen.getByRole('link', { name: 'Jede Auflage' })).toHaveAttribute('aria-current');
			expect(screen.getByTestId('edition-hint')).toHaveTextContent('gelten für jede Auflage');
			expect(mocks.fetchWantedCandidates.mock.calls[0][0]).toMatchObject({
				series_slug: 'john-sinclair',
				edition: undefined
			});
			expect(mocks.addWantedBulk).toHaveBeenCalledWith([secondSkulls.id, secondDouble.id], false);
		});

		it('limits candidates and wishes to the edition in the address', async () => {
			setTestURL('/trades/wanted/add?series=john-sinclair&edition=2');
			render(WantedAddPage);
			const user = userEvent.setup();

			const items = await screen.findAllByTestId('candidate-item');
			expect(items[0]).toHaveTextContent('John Sinclair · 2. Auflage · #12');
			expect(items[1]).toHaveTextContent('John Sinclair · 2. Auflage · #13/14');
			expect(screen.getByTestId('edition-hint')).toHaveTextContent('gelten nur für diese Auflage');
			expect(mocks.fetchWantedCandidates.mock.calls[0][0]).toMatchObject({ edition: '2' });
			await user.click(screen.getByRole('checkbox', { name: /Die teuflischen Schädel/ }));
			await user.click(screen.getByTestId('add-selection'));
			expect(mocks.addWantedBulk).toHaveBeenCalledWith([secondSkulls.id], true);

			// The main edition can also be meant on its own.
			expect(screen.getByRole('link', { name: '1. Auflage' })).toHaveAttribute(
				'href',
				'/trades/wanted/add?series=john-sinclair&edition=1'
			);
			await user.selectOptions(screen.getByLabelText('Serie'), '');
			expect(screen.queryByTestId('edition-switch')).not.toBeInTheDocument();
		});

		it('explains an unknown edition or series instead of searching', async () => {
			setTestURL('/trades/wanted/add?series=john-sinclair&edition=9');
			render(WantedAddPage);

			expect(await screen.findByRole('link', { name: 'Jede Auflage anzeigen' })).toHaveAttribute(
				'href',
				'/trades/wanted/add?series=john-sinclair'
			);
			expect(screen.getByRole('button', { name: 'Suchen' })).toBeDisabled();
			expect(screen.queryByTestId('candidates-empty')).not.toBeInTheDocument();

			setTestURL('/trades/wanted/add?series=unknown');
			expect(await screen.findByTestId('series-unknown')).toHaveTextContent('nicht verfügbar');
			expect(mocks.fetchWantedCandidates).not.toHaveBeenCalled();
		});
	});

	it('redirects unauthenticated users without loading series', async () => {
		const { goto } = await import('$app/navigation');
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });

		render(WantedAddPage);

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mocks.fetchSeries).not.toHaveBeenCalled();
	});
});
