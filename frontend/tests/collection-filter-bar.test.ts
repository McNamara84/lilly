import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import CollectionFilterBar from '../src/lib/components/collection/CollectionFilterBar.svelte';
import type { CollectionQueryParams } from '#lib/api/collection.js';
import { sinclair } from './fixtures/editions';

describe('CollectionFilterBar', () => {
	let onfilterchange: (params: CollectionQueryParams, replace?: boolean) => void;

	const seriesOptions = [
		{ slug: 'maddrax', name: 'Maddrax' },
		{ slug: 'perry-rhodan', name: 'Perry Rhodan' }
	];

	beforeEach(() => {
		onfilterchange = vi.fn();
	});

	it('renders the filter bar', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		expect(screen.getByTestId('collection-filter-bar')).toBeInTheDocument();
	});

	it('renders series dropdown with options', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const select = screen.getByLabelText('Serie') as HTMLSelectElement;
		expect(select).toBeInTheDocument();
		expect(select.options).toHaveLength(3); // "Alle Serien" + 2 series
		expect(select.options[0]).toHaveTextContent('Alle Serien');
		expect(select.options[1]).toHaveTextContent('Maddrax');
		expect(select.options[2]).toHaveTextContent('Perry Rhodan');
	});

	it('fires onfilterchange when series is selected', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const select = screen.getByLabelText('Serie') as HTMLSelectElement;
		await fireEvent.change(select, { target: { value: 'maddrax' } });

		expect(onfilterchange).toHaveBeenCalledWith(
			expect.objectContaining({ series_slug: 'maddrax' })
		);
	});

	it('renders all status filter chips', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		expect(screen.getByTestId('status-filter-all')).toBeInTheDocument();
		expect(screen.getByTestId('status-filter-owned')).toBeInTheDocument();
		expect(screen.getByTestId('status-filter-duplicate')).toBeInTheDocument();
		expect(screen.getByTestId('status-filter-wanted')).toBeInTheDocument();
		expect(screen.getByTestId('status-filter-missing')).toBeInTheDocument();
	});

	it('defaults to "Alle" status', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		expect(screen.getByTestId('status-filter-all')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-filter-owned')).toHaveAttribute('aria-checked', 'false');
	});

	it('fires onfilterchange when status chip is clicked', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-filter-owned'));

		expect(onfilterchange).toHaveBeenCalledWith(expect.objectContaining({ status: 'owned' }));
	});

	it('updates aria-checked when status chip is clicked', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-filter-wanted'));

		expect(screen.getByTestId('status-filter-wanted')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-filter-all')).toHaveAttribute('aria-checked', 'false');
	});

	it('renders sort dropdown', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const sortSelect = screen.getByLabelText('Sortierung') as HTMLSelectElement;
		expect(sortSelect).toBeInTheDocument();
		expect(sortSelect.options).toHaveLength(6);
	});

	it('fires onfilterchange when sort changes', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const sortSelect = screen.getByLabelText('Sortierung');
		await fireEvent.change(sortSelect, { target: { value: 'title' } });

		expect(onfilterchange).toHaveBeenCalledWith(expect.objectContaining({ sort: 'title' }));
	});

	it('renders sort direction toggle defaulting to ascending', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const toggle = screen.getByTestId('sort-dir-toggle');
		expect(toggle).toBeInTheDocument();
		expect(toggle).toHaveTextContent('↑');
	});

	it('toggles sort direction on click', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});
		const user = userEvent.setup();

		const toggle = screen.getByTestId('sort-dir-toggle');
		await user.click(toggle);

		expect(toggle).toHaveTextContent('↓');
		expect(onfilterchange).toHaveBeenCalledWith(expect.objectContaining({ sort_dir: 'desc' }));

		await user.click(toggle);
		expect(toggle).toHaveTextContent('↑');
	});

	it('renders separate metadata filters', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		expect(screen.getByLabelText('Heftnummer')).toBeInTheDocument();
		expect(screen.getByLabelText('Zustand')).toBeInTheDocument();
		expect(screen.getByLabelText('Titel')).toBeInTheDocument();
		expect(screen.getByLabelText('Autor')).toBeInTheDocument();
	});

	it('fires onfilterchange on title input (debounced)', async () => {
		vi.useFakeTimers();
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const search = screen.getByTestId('title-filter');
		await fireEvent.input(search, { target: { value: 'Dunkle' } });

		// Should not fire immediately (debounced)
		expect(onfilterchange).not.toHaveBeenCalled();

		// Advance past debounce delay
		vi.advanceTimersByTime(300);

		expect(onfilterchange).toHaveBeenCalledTimes(1);
		const call = (onfilterchange as ReturnType<typeof vi.fn>).mock.calls[0][0];
		expect(call.title).toBe('Dunkle');
		vi.useRealTimers();
	});

	it('keeps inputs usable and emits only the latest rapid edit while a request is pending', async () => {
		vi.useFakeTimers();
		try {
			const pendingRequest = Promise.withResolvers<void>();
			const onChange = vi.fn(() => pendingRequest.promise);
			render(CollectionFilterBar, {
				props: { series_options: seriesOptions, onfilterchange: onChange }
			});
			const title = screen.getByTestId('title-filter');
			await fireEvent.input(title, { target: { value: 'First search' } });
			await vi.advanceTimersByTimeAsync(300);
			expect(onChange).toHaveBeenCalledTimes(1);
			await fireEvent.input(title, { target: { value: 'Second' } });
			await vi.advanceTimersByTimeAsync(150);
			await fireEvent.input(title, { target: { value: 'Latest search' } });
			await vi.advanceTimersByTimeAsync(299);
			expect(onChange).toHaveBeenCalledTimes(1);
			expect(title).toBeEnabled();
			expect(title).toHaveValue('Latest search');
			await vi.advanceTimersByTimeAsync(1);
			expect(onChange).toHaveBeenCalledTimes(2);
			expect(onChange).toHaveBeenLastCalledWith({ title: 'Latest search' }, true);
			pendingRequest.resolve();
		} finally {
			vi.useRealTimers();
		}
	});

	describe('typed text', () => {
		const type = (field: HTMLElement, value: string) =>
			fireEvent.input(field, { target: { value } });
		const renderBar = (value: CollectionQueryParams = {}) =>
			render(CollectionFilterBar, {
				props: { series_options: seriesOptions, value, onfilterchange }
			});

		beforeEach(() => {
			vi.useFakeTimers();
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		it.each(['title', 'author'])('keeps what is typed in the %s filter', async (name) => {
			const { rerender } = renderBar();
			const field = screen.getByTestId(`${name}-filter`);

			await type(field, 'Der ');
			await vi.advanceTimersByTimeAsync(300);
			expect(onfilterchange).toHaveBeenLastCalledWith({ [name]: 'Der' });
			await type(field, 'Der F'); // The address of the first search arrives only now.
			await rerender({ value: { [name]: 'Der' } });
			expect(field).toHaveValue('Der F');

			await type(field, 'Der Flug ');
			await vi.advanceTimersByTimeAsync(300);
			expect(onfilterchange).toHaveBeenLastCalledWith({ [name]: 'Der Flug' }, true);
			await rerender({ value: { [name]: 'Der Flug' } });
			expect(field).toHaveValue('Der Flug ');
		});

		it('follows the history and starts a new entry afterwards', async () => {
			const { rerender } = renderBar();
			const field = screen.getByTestId('title-filter');
			await type(field, 'Berlin');
			await vi.advanceTimersByTimeAsync(300);
			await rerender({ value: { title: 'Berlin' } });

			await rerender({ value: {} });
			expect(field).toHaveValue('');
			await rerender({ value: { title: 'Berlin' } });
			expect(field).toHaveValue('Berlin');

			await type(field, 'Berliner');
			await vi.advanceTimersByTimeAsync(300);
			expect(onfilterchange).toHaveBeenLastCalledWith({ title: 'Berliner' });
		});

		it('drops a pending search when the address changes', async () => {
			const { rerender } = renderBar();
			const field = screen.getByTestId('title-filter');

			await type(field, 'Berlin');
			await rerender({ value: { author: 'Zybell' } });
			await vi.advanceTimersByTimeAsync(300);

			expect(onfilterchange).not.toHaveBeenCalled();
			expect(field).toHaveValue('');
			expect(screen.getByTestId('author-filter')).toHaveValue('Zybell');
		});

		it('does not search again for a trailing space', async () => {
			renderBar({ title: 'Der' });

			await type(screen.getByTestId('title-filter'), 'Der ');
			await vi.advanceTimersByTimeAsync(300);

			expect(onfilterchange).not.toHaveBeenCalled();
		});

		it('starts a new history entry in another field', async () => {
			renderBar();

			await type(screen.getByTestId('title-filter'), 'Berlin');
			await vi.advanceTimersByTimeAsync(300);
			await type(screen.getByTestId('author-filter'), 'Zybell');
			await vi.advanceTimersByTimeAsync(300);

			expect(vi.mocked(onfilterchange).mock.calls).toEqual([
				[{ title: 'Berlin' }],
				[{ title: 'Berlin', author: 'Zybell' }]
			]);
		});

		it('reports typed text once together with a selection', async () => {
			renderBar();

			await type(screen.getByTestId('title-filter'), 'Berlin ');
			await fireEvent.change(screen.getByLabelText('Sortierung'), { target: { value: 'title' } });
			await vi.advanceTimersByTimeAsync(300);
			expect(vi.mocked(onfilterchange).mock.calls).toEqual([[{ title: 'Berlin', sort: 'title' }]]);
			expect(screen.getByTestId('title-filter')).toHaveValue('Berlin ');

			await type(screen.getByTestId('title-filter'), 'Berliner');
			await vi.advanceTimersByTimeAsync(300);
			expect(onfilterchange).toHaveBeenLastCalledWith({ title: 'Berliner', sort: 'title' });
		});
	});

	it('opens and closes the detailed filters only on request', async () => {
		const { rerender } = render(CollectionFilterBar, {
			props: {
				series_options: seriesOptions,
				value: { title: 'Eis', author: 'Zybell', status: 'owned' },
				onfilterchange
			}
		});
		const toggle = screen.getByTestId('advanced-filter-toggle');
		expect(toggle).toHaveTextContent('Filter (2)'); // The status is visible anyway.
		expect(toggle).toHaveAttribute('aria-expanded', 'false');

		await userEvent.click(toggle);
		expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await rerender({ value: { title: 'Eis' } });
		expect(toggle).toHaveAttribute('aria-expanded', 'true');

		await userEvent.click(screen.getByTestId('close-filters'));
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(toggle).toHaveFocus();
		await rerender({ value: { title: 'Eis', status: 'wanted' } });
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
	});

	it('closes the detailed filters with the button that opened them', async () => {
		const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
		render(CollectionFilterBar, { props: { series_options: seriesOptions, onfilterchange } });
		const user = userEvent.setup();
		const toggle = screen.getByTestId('advanced-filter-toggle');

		await user.click(toggle);
		expect(scroll).toHaveBeenCalledOnce();
		await user.click(toggle);

		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		// The page only moves to show the open filters.
		expect(scroll).toHaveBeenCalledOnce();
		scroll.mockRestore();
	});

	it('closes the detailed filters with Escape and keeps the typed text', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, value: { title: 'Eis' }, onfilterchange }
		});
		const user = userEvent.setup();
		const toggle = screen.getByTestId('advanced-filter-toggle');
		const title = screen.getByTestId('title-filter');

		await user.click(toggle);
		await user.click(title);
		await user.keyboard('{Escape}');

		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(toggle).toHaveFocus();
		expect(title).toHaveValue('Eis');
		expect(onfilterchange).not.toHaveBeenCalled();
	});

	it('closes the detailed filters with Escape before a field was used', async () => {
		render(CollectionFilterBar, { props: { series_options: seriesOptions, onfilterchange } });
		const outside = document.body.appendChild(document.createElement('button'));
		const user = userEvent.setup();
		const toggle = screen.getByTestId('advanced-filter-toggle');

		await user.click(toggle);
		await user.keyboard('{Escape}');
		expect(toggle).toHaveAttribute('aria-expanded', 'false');

		// Safari does not focus a button on click.
		await user.click(toggle);
		toggle.blur();
		await user.keyboard('{Escape}');
		expect(toggle).toHaveAttribute('aria-expanded', 'false');

		// Another part of the page, such as the detail sheet, uses the key itself.
		await user.click(toggle);
		outside.focus();
		await user.keyboard('{Escape}');
		expect(toggle).toHaveAttribute('aria-expanded', 'true');
		outside.remove();
	});

	it.each([
		[{}, 'Filter'],
		[{ series_slug: 'maddrax', status: 'owned', sort: 'title' }, 'Filter'],
		[
			{
				series_slug: 'john-sinclair',
				edition: '2',
				issue_number: 5,
				condition: 'Z1',
				title: 'Eis',
				author: 'Dark'
			},
			'Filter (5)'
		]
	])('counts only the hidden filters of %o', (value, label) => {
		render(CollectionFilterBar, {
			props: { series_options: [...seriesOptions, sinclair], value, onfilterchange }
		});

		expect(screen.getByTestId('advanced-filter-toggle').textContent?.trim()).toBe(label);
	});

	it('shows the order that applies to missing issues', async () => {
		render(CollectionFilterBar, {
			props: {
				series_options: seriesOptions,
				value: { series_slug: 'maddrax', sort: 'added' },
				onfilterchange
			}
		});

		await fireEvent.click(screen.getByTestId('status-filter-missing'));

		// Missing issues have no date, so the query falls back to the issue number.
		expect(onfilterchange).toHaveBeenLastCalledWith({ series_slug: 'maddrax', status: 'missing' });
		expect(screen.getByLabelText('Sortierung')).toHaveValue('issue_number');
	});

	it('combines issue number, condition, title and author filters', async () => {
		vi.useFakeTimers();
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		await fireEvent.input(screen.getByTestId('issue-number-filter'), {
			target: { value: '42' }
		});
		await fireEvent.change(screen.getByTestId('condition-filter'), {
			target: { value: 'Z2' }
		});
		await fireEvent.input(screen.getByTestId('title-filter'), {
			target: { value: 'Dunkle' }
		});
		await fireEvent.input(screen.getByTestId('author-filter'), {
			target: { value: 'Zybell' }
		});
		vi.advanceTimersByTime(300);

		expect(onfilterchange).toHaveBeenLastCalledWith(
			expect.objectContaining({
				issue_number: 42,
				condition: 'Z2',
				title: 'Dunkle',
				author: 'Zybell'
			})
		);
		vi.useRealTimers();
	});

	it('does not include default values in params', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});
		const user = userEvent.setup();

		// Click "Alle" which is already selected — emitChange still fires
		await user.click(screen.getByTestId('status-filter-all'));

		// Canonical defaults are omitted from the URL-backed query.
		expect(onfilterchange).toHaveBeenCalledWith({});
	});

	it('renders with empty series_options', () => {
		render(CollectionFilterBar, {
			props: { series_options: [], onfilterchange }
		});

		const select = screen.getByLabelText('Serie') as HTMLSelectElement;
		expect(select.options).toHaveLength(1); // Only "Alle Serien"
	});

	it('has accessible labels for all controls', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		expect(screen.getByLabelText('Serie')).toBeInTheDocument();
		expect(screen.getByLabelText('Status-Filter')).toBeInTheDocument();
		expect(screen.getByLabelText('Sortierung')).toBeInTheDocument();
		expect(screen.getByLabelText(/Aufsteigend/)).toBeInTheDocument();
		expect(screen.getByLabelText('Heftnummer')).toBeInTheDocument();
		expect(screen.getByLabelText('Zustand')).toBeInTheDocument();
		expect(screen.getByLabelText('Titel')).toBeInTheDocument();
		expect(screen.getByLabelText('Autor')).toBeInTheDocument();
	});

	it('disables "Fehlend" chip when no series is selected', () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const missingChip = screen.getByTestId('status-filter-missing');
		expect(missingChip).toHaveAttribute('aria-disabled', 'true');
	});

	it('changes the status with the arrow keys and skips "Fehlend" without a series', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, value: { status: 'wanted' }, onfilterchange }
		});
		const wanted = screen.getByTestId('status-filter-wanted');
		expect(screen.getAllByRole('radio').filter((radio) => radio.tabIndex === 0)).toEqual([wanted]);

		wanted.focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(screen.getByTestId('status-filter-all')).toHaveFocus();
		expect(screen.getByTestId('status-filter-all')).toHaveAttribute('aria-checked', 'true');
		expect(onfilterchange).toHaveBeenCalledOnce();
		expect(vi.mocked(onfilterchange).mock.lastCall?.[0]).not.toHaveProperty('status', 'wanted');

		await fireEvent.change(screen.getByLabelText('Serie'), { target: { value: 'maddrax' } });
		await fireEvent.keyDown(screen.getByTestId('status-filter-all'), { key: 'ArrowLeft' });
		expect(screen.getByTestId('status-filter-missing')).toHaveFocus();
	});

	it('enables "Fehlend" chip when a series is selected', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const select = screen.getByLabelText('Serie') as HTMLSelectElement;
		await fireEvent.change(select, { target: { value: 'maddrax' } });

		const missingChip = screen.getByTestId('status-filter-missing');
		expect(missingChip).toHaveAttribute('aria-disabled', 'false');
	});

	it('does not fire onfilterchange when disabled "Fehlend" chip is clicked', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-filter-missing'));

		// Should not have been called because no series is selected
		expect(onfilterchange).not.toHaveBeenCalled();
	});

	it('resets status to "Alle" when series is deselected while "Fehlend" is active', async () => {
		render(CollectionFilterBar, {
			props: { series_options: seriesOptions, onfilterchange }
		});

		const select = screen.getByLabelText('Serie') as HTMLSelectElement;
		// Select a series first
		await fireEvent.change(select, { target: { value: 'maddrax' } });
		const user = userEvent.setup();

		// Click Fehlend
		await user.click(screen.getByTestId('status-filter-missing'));

		// Deselect series
		await fireEvent.change(select, { target: { value: '' } });

		// "Alle" should be active again
		expect(screen.getByTestId('status-filter-all')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-filter-missing')).toHaveAttribute('aria-checked', 'false');
	});

	it('initializes controls from URL-backed value props', () => {
		render(CollectionFilterBar, {
			props: {
				series_options: seriesOptions,
				value: {
					series_slug: 'maddrax',
					status: 'owned',
					issue_number: 42,
					condition: 'Z1',
					title: 'Dunkle',
					author: 'Zybell',
					sort: 'author',
					sort_dir: 'desc'
				},
				onfilterchange
			}
		});

		expect(screen.getByLabelText('Serie')).toHaveValue('maddrax');
		expect(screen.getByTestId('status-filter-owned')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByLabelText('Heftnummer')).toHaveValue(42);
		expect(screen.getByLabelText('Zustand')).toHaveValue('Z1');
		expect(screen.getByLabelText('Titel')).toHaveValue('Dunkle');
		expect(screen.getByLabelText('Autor')).toHaveValue('Zybell');
		expect(screen.getByLabelText('Sortierung')).toHaveValue('author');
		expect(screen.getByTestId('sort-dir-toggle')).toHaveTextContent('↓');
	});

	it('disables and clears condition when missing status is selected', async () => {
		render(CollectionFilterBar, {
			props: {
				series_options: seriesOptions,
				value: { series_slug: 'maddrax', condition: 'Z1' },
				onfilterchange
			}
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-filter-missing'));

		expect(screen.getByTestId('condition-filter')).toBeDisabled();
		expect(onfilterchange).toHaveBeenLastCalledWith({
			series_slug: 'maddrax',
			status: 'missing'
		});
	});

	it('resets filters and sorting in one action', async () => {
		render(CollectionFilterBar, {
			props: {
				series_options: seriesOptions,
				value: { series_slug: 'maddrax', title: 'Dunkle', sort: 'author', sort_dir: 'desc' },
				onfilterchange
			}
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('reset-filters'));

		expect(onfilterchange).toHaveBeenLastCalledWith({});
		expect(screen.getByLabelText('Serie')).toHaveValue('');
		expect(screen.getByLabelText('Titel')).toHaveValue('');
		expect(screen.getByLabelText('Sortierung')).toHaveValue('issue_number');
		expect(screen.getByTestId('sort-dir-toggle')).toHaveTextContent('↑');
	});

	it('offers the editions of a series that has several', async () => {
		const value = { series_slug: 'john-sinclair', edition: '2', status: 'missing' };
		render(CollectionFilterBar, {
			props: { series_options: [...seriesOptions, sinclair], value, onfilterchange }
		});
		const user = userEvent.setup();

		const editions = screen.getByLabelText('Auflage') as HTMLSelectElement;
		expect([...editions.options].map((option) => option.text)).toEqual([
			'Alle Auflagen',
			'1. Auflage',
			'2. Auflage',
			'3. Auflage'
		]);
		expect(editions).toHaveValue('2');
		await user.selectOptions(editions, '1. Auflage');
		expect(onfilterchange).toHaveBeenLastCalledWith({ ...value, edition: '1' });

		// The edition belongs to the series and goes with it.
		await user.selectOptions(screen.getByLabelText('Serie'), 'maddrax');
		expect(onfilterchange).toHaveBeenLastCalledWith({ series_slug: 'maddrax', status: 'missing' });
		expect(screen.queryByLabelText('Auflage')).not.toBeInTheDocument();
	});
});
