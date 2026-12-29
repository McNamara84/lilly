import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import ActionMessage, { type ActionResult } from '#lib/components/ui/ActionMessage.svelte';

const saved: ActionResult = { kind: 'success', text: 'Gespeichert.' };
const failed: ActionResult = { kind: 'error', text: 'Das hat nicht geklappt.' };
const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');

function show(result: ActionResult | null) {
	return render(ActionMessage, { result, testid: 'message' });
}

describe('ActionMessage', () => {
	beforeEach(() => scroll.mockReset());

	it('keeps an empty status region ready for the next message', () => {
		show(null);
		expect(screen.getByRole('status')).toBeEmptyDOMElement();
		expect(screen.queryByTestId('message')).not.toBeInTheDocument();
		expect(scroll).not.toHaveBeenCalled();
	});

	it('announces a success politely', async () => {
		const { rerender } = show(null);
		const region = screen.getByRole('status');
		await rerender({ result: saved });
		expect(region).toContainElement(screen.getByTestId('message'));
		expect(screen.getByTestId('message')).toHaveTextContent('Gespeichert.');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('announces an error at once and only once', () => {
		show(failed);
		const alert = screen.getByRole('alert');
		expect(alert).toHaveTextContent('Das hat nicht geklappt.');
		expect(alert).toBe(screen.getByTestId('message'));
		expect(screen.getByRole('status')).toBeEmptyDOMElement();
	});

	it.each([saved, failed])('shows $kind also by an icon that is not read out', (result) => {
		const { container } = show(result);
		const icons = container.querySelectorAll('svg');
		expect(icons).toHaveLength(1);
		expect(icons[0]).toHaveAttribute('aria-hidden', 'true');
		expect(container.querySelector('[aria-live]')).toBeNull();
	});

	it.each([saved, failed])('moves the page only as far as $kind needs', (result) => {
		show(result);
		expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
		expect(scroll.mock.contexts[0]).toBe(screen.getByTestId('message'));
	});

	it('leaves the page where it is when nobody pressed a button', () => {
		show({ ...saved, automatic: true });
		expect(screen.getByTestId('message')).toBeInTheDocument();
		expect(scroll).not.toHaveBeenCalled();
	});

	it.each([saved, failed])('repeats the same $kind for the next attempt', async (result) => {
		const { rerender } = show(result);
		const first = screen.getByTestId('message');
		await rerender({ result: null });
		expect(first).not.toBeInTheDocument();
		await rerender({ result: { ...result } });
		const second = screen.getByTestId('message');
		expect(second).not.toBe(first);

		// An action that fails at once leaves no time to remove the old message.
		await rerender({ result: { ...result } });
		expect(screen.getByTestId('message')).not.toBe(second);
	});
});
