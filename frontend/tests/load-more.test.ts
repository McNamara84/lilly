import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import LoadMore from '../src/lib/components/collection/LoadMore.svelte';

/** The button is always close to the visible area. */
class VisibleObserver {
	constructor(private readonly callback: IntersectionObserverCallback) {}
	observe() {
		this.callback(
			[{ isIntersecting: true } as IntersectionObserverEntry],
			this as unknown as IntersectionObserver
		);
	}
	disconnect() {}
}

describe('LoadMore', () => {
	const onload = vi.fn();
	const firstPage = {
		shown: 100,
		total: 2529,
		has_more: true,
		loading: false,
		error: null,
		onload
	};

	beforeEach(() => {
		onload.mockReset();
		vi.stubGlobal('IntersectionObserver', VisibleObserver);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('loads three times by itself, then waits for the button', async () => {
		const { rerender } = render(LoadMore, { props: firstPage });
		for (const shown of [200, 300, 400, 400]) await rerender({ shown });
		expect(onload.mock.calls).toEqual([[false], [false], [false]]);
		expect(screen.getByTestId('collection-count')).toHaveTextContent('400 von 2.529 Einträgen');

		await userEvent.click(screen.getByRole('button', { name: 'Weitere laden' }));
		expect(onload).toHaveBeenCalledTimes(4);
		expect(onload).toHaveBeenLastCalledWith(true);

		await rerender({ shown: 500 });
		expect(onload).toHaveBeenCalledTimes(5);
		expect(onload).toHaveBeenLastCalledWith(false);
	});

	it('waits until the button is close to the visible area', () => {
		vi.stubGlobal(
			'IntersectionObserver',
			class extends VisibleObserver {
				observe() {}
			}
		);
		render(LoadMore, { props: firstPage });

		expect(onload).not.toHaveBeenCalled();
	});

	it('works without an intersection observer', async () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		render(LoadMore, { props: firstPage });

		await userEvent.click(screen.getByTestId('collection-load-more'));

		expect(onload.mock.calls).toEqual([[true]]);
	});

	it('neither loads twice nor loses the focus while loading', async () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		const { rerender } = render(LoadMore, { props: firstPage });
		const button = screen.getByTestId('collection-load-more');
		await userEvent.click(button);
		vi.stubGlobal('IntersectionObserver', VisibleObserver);

		await rerender({ loading: true });
		await userEvent.click(button);

		expect(onload).toHaveBeenCalledTimes(1);
		expect(button).toHaveTextContent('Lädt …');
		expect(button).toHaveAttribute('aria-disabled', 'true');
		expect(button).toHaveFocus();
	});

	it('pauses after an error until the user tries again', async () => {
		render(LoadMore, { props: { ...firstPage, error: 'Unavailable' } });

		expect(screen.getByRole('alert')).toHaveTextContent('Unavailable');
		expect(onload).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(onload.mock.calls).toEqual([[true]]);
	});

	it('only shows the number of entries at the end', () => {
		render(LoadMore, { props: { ...firstPage, shown: 2529, has_more: false } });

		expect(screen.getByRole('status')).toHaveTextContent('2.529 von 2.529 Einträgen');
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
		expect(onload).not.toHaveBeenCalled();
	});
});
