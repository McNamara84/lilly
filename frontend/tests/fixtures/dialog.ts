import { fireEvent } from '@testing-library/svelte';

const FOCUSABLE = [
	'button:not([disabled])',
	'a[href]',
	'input:not([disabled])',
	'select:not([disabled])',
	'textarea:not([disabled])'
].join(',');

/** jsdom has no modal dialogs. Moves the focus in and back out like a browser does. */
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
