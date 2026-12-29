import { fireEvent } from '@testing-library/svelte';

const FOCUSABLE = [
	'button:not([disabled])',
	'a[href]',
	'input:not([disabled])',
	'select:not([disabled])',
	'textarea:not([disabled])'
].join(',');

/** jsdom has no modal dialogs. Moves the focus in and back out like a browser does. Used by the setup of all tests. */
export function stubDialogs(): void {
	const openers = new WeakMap<HTMLDialogElement, Element | null>();
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
		openers.set(this, document.activeElement);
		this.querySelector<HTMLElement>(FOCUSABLE)?.focus();
	};
	HTMLDialogElement.prototype.close = function () {
		if (!this.open) return;
		this.open = false;
		(openers.get(this) as HTMLElement | null)?.focus();
		this.dispatchEvent(new Event('close'));
	};
}

/** Asks a dialog to close, as Escape and the back gesture of Android do. */
export async function pressEscape(dialog: HTMLElement): Promise<void> {
	const allowed = await fireEvent(dialog, new Event('cancel', { cancelable: true }));
	if (allowed) (dialog as HTMLDialogElement).close();
}

/** A click of a mouse or a finger. The ones of `userEvent` have no position. */
export function clickAt(element: Element, x: number, y: number): Promise<boolean> {
	return fireEvent.click(element, { clientX: x, clientY: y, detail: 1 });
}

/** Closes a dialog like Chrome when Escape is pressed again and again: the page cannot prevent it. */
export async function forceClosed(dialog: HTMLElement): Promise<void> {
	await fireEvent(dialog, new Event('cancel', { cancelable: false }));
	(dialog as HTMLDialogElement).close();
}

/** Presses and releases next to a dialog. The browser reports the dialog itself for its backdrop. */
export async function clickBeside(dialog: HTMLElement): Promise<void> {
	await fireEvent.pointerDown(dialog);
	await fireEvent.click(dialog);
}
