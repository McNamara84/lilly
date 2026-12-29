import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/svelte';
import { absorbDoubleClick } from '#lib/utils/double-click.js';
import { clickAt } from './fixtures/dialog';

describe('second click of a double click', () => {
	/** When the user clicks. A busy page handles the click later. */
	let clickedAt = 0;
	let lag = 0;
	let behind: HTMLButtonElement;
	const onclick = vi.fn();
	const onmousedown = vi.fn();

	beforeEach(() => {
		// Every test starts long after the one before.
		clickedAt += 10_000;
		lag = 0;
		vi.spyOn(Event.prototype, 'timeStamp', 'get').mockImplementation(() => clickedAt);
		vi.spyOn(performance, 'now').mockImplementation(() => clickedAt + lag);
		onclick.mockReset();
		onmousedown.mockReset();
		behind = document.createElement('button');
		behind.addEventListener('click', onclick);
		behind.addEventListener('mousedown', onmousedown);
		document.body.replaceChildren(behind);
	});

	/** The first click closes a dialog, which is no longer there for the second one. */
	async function closeDialog(x = 50, y = 50) {
		const dialog = document.createElement('div');
		document.body.append(dialog);
		const close = absorbDoubleClick();
		await clickAt(dialog, x, y);
		dialog.remove();
		close();
	}

	it('does not reach what lies behind a closed dialog', async () => {
		await closeDialog();
		clickedAt += 120;
		expect(await fireEvent.mouseDown(behind, { clientX: 52, clientY: 49, detail: 2 })).toBe(false);
		await clickAt(behind, 52, 49);
		expect(onmousedown).not.toHaveBeenCalled();
		expect(onclick).not.toHaveBeenCalled();
	});

	it('does not reach a dialog that the first click opened', async () => {
		await clickAt(document.body, 50, 50);
		absorbDoubleClick();
		clickedAt += 120;
		await clickAt(behind, 50, 50);
		expect(onclick).not.toHaveBeenCalled();
	});

	it('does not reach what lies behind if the busy page handles it late', async () => {
		await closeDialog();
		clickedAt += 120;
		lag = 700;
		await clickAt(behind, 50, 50);
		expect(onclick).not.toHaveBeenCalled();
	});

	it.each([
		['somewhere else', 120, 90],
		['half a second later', 500, 50]
	])('works %s', async (_name, delay, x) => {
		await closeDialog();
		clickedAt += delay;
		await clickAt(behind, x, 50);
		expect(onclick).toHaveBeenCalledOnce();
	});

	it('works while no dialog opens or closes', async () => {
		await clickAt(behind, 50, 50);
		clickedAt += 120;
		await clickAt(behind, 50, 50);
		expect(onclick).toHaveBeenCalledTimes(2);
	});

	it('leaves clicks without a position to the keyboard', async () => {
		await closeDialog(0, 0);
		clickedAt += 120;
		await clickAt(behind, 0, 0);
		expect(onclick).toHaveBeenCalledOnce();
	});
});
