import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/svelte';
import { radioGroupKeys } from '../src/lib/utils/radio-group';

let remove: () => void;

/** A, B, C (not available) and D. A click selects, like in the components. */
function openGroup(selected: string): HTMLElement {
	const group = document.createElement('div');
	for (const name of ['A', 'B', 'C', 'D']) {
		const radio = document.createElement('button');
		radio.textContent = name;
		radio.setAttribute('role', 'radio');
		radio.setAttribute('aria-checked', String(name === selected));
		if (name === 'C') radio.setAttribute('aria-disabled', 'true');
		radio.onclick = () => {
			for (const other of group.children) {
				other.setAttribute('aria-checked', String(other === radio));
			}
		};
		group.append(radio);
	}
	document.body.append(group);
	remove = radioGroupKeys(group);
	const current = [...group.children].find((radio) => radio.textContent === selected);
	(current as HTMLElement).focus();
	return group;
}

const chosen = (group: HTMLElement) => group.querySelector('[aria-checked="true"]')?.textContent;

afterEach(() => {
	remove();
	document.body.replaceChildren();
});

describe('keys of a radio group', () => {
	it.each([
		['ArrowRight', 'B', 'D'],
		['ArrowDown', 'B', 'D'],
		['ArrowRight', 'D', 'A'],
		['ArrowLeft', 'A', 'D'],
		['ArrowUp', 'A', 'D'],
		['ArrowLeft', 'D', 'B'],
		['Home', 'B', 'A'],
		['End', 'B', 'D']
	])('%s selects from %s the option %s and moves the focus', async (key, from, to) => {
		const group = openGroup(from);
		const kept = await fireEvent.keyDown(document.activeElement!, { key });
		expect(chosen(group)).toBe(to);
		expect(document.activeElement).toHaveTextContent(to);
		// Otherwise the page would scroll as well.
		expect(kept).toBe(false);
	});

	it.each([
		['Tab', {}],
		['a', {}],
		// Browsers go back with this combination.
		['ArrowLeft', { altKey: true }],
		['ArrowRight', { ctrlKey: true }],
		['ArrowRight', { metaKey: true }]
	])('leaves %s with %o to the browser', async (key, modifiers) => {
		const group = openGroup('B');
		const kept = await fireEvent.keyDown(document.activeElement!, { key, ...modifiers });
		expect(chosen(group)).toBe('B');
		expect(kept).toBe(true);
	});

	it('does nothing once it is removed', async () => {
		const group = openGroup('A');
		remove();
		await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
		expect(chosen(group)).toBe('A');
	});
});
