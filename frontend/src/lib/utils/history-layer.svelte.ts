import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

export interface HistoryLayer {
	/** Adds an entry to the history. Waits for a running `leave`. */
	enter(): Promise<void>;
	/** Goes back if the entry is the current one, otherwise does nothing. */
	leave(): Promise<void>;
}

/**
 * Lets the back button close something that lies above the page, such as a dialog. Call it while a
 * component is initialised. `onback` reports that the user went back.
 */
export function createHistoryLayer(onback: () => void): HistoryLayer {
	let own: string | undefined;
	let address = '';
	let arrived: (() => void) | undefined;
	/** The browser needs a moment to go back, so every step waits for the one before. */
	let steps = Promise.resolve();

	$effect(() => {
		const { state, url } = page;
		if (own === undefined || state.layer === own) return;
		own = undefined;
		if (arrived) arrived();
		// Another address belongs to another page, on which there is nothing to close.
		else if (url.href === address) untrack(onback);
	});

	async function push() {
		// Entries survive a reload. A new token keeps an old one from looking like the current one.
		const layer = crypto.randomUUID();
		address = page.url.href;
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- it is the current address
			await goto(address, { shallow: true, state: { layer } });
		} catch {
			// The layer also works without an entry, only the back button does not close it.
		}
		if (page.state.layer === layer) own = layer;
	}

	async function pop() {
		if (own === undefined || page.state.layer !== own) return;
		await new Promise<void>((resolve) => {
			arrived = resolve;
			history.back();
		});
		arrived = undefined;
	}

	return {
		enter: () => (steps = steps.then(push)),
		leave: () => (steps = steps.then(pop))
	};
}
