import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseTheme, getTheme, initializeTheme, THEME_KEY } from '#lib/theme.svelte.js';

const root = document.documentElement;
let stop: (() => void) | undefined;
let systemTheme: 'light' | 'dark';
let systemListeners: Set<() => void>;

/** Changes the theme of the operating system while the page is open. */
function changeSystem(theme: 'light' | 'dark') {
	systemTheme = theme;
	for (const listener of systemListeners) listener();
}

function prepare(stored: string | null, system: 'light' | 'dark') {
	if (stored === null) localStorage.removeItem(THEME_KEY);
	else localStorage.setItem(THEME_KEY, stored);
	systemTheme = system;
}

/** Stores a choice like another tab does: the event reaches only the other tabs. */
function chooseInOtherTab(stored: string | null, key: string | null = THEME_KEY) {
	if (stored === null) localStorage.removeItem(THEME_KEY);
	else localStorage.setItem(THEME_KEY, stored);
	window.dispatchEvent(new StorageEvent('storage', { key, newValue: stored }));
}

function runInlineScript() {
	const code = readFileSync('src/app.html', 'utf8').match(
		/<script nonce="%sveltekit\.nonce%">([\s\S]*?)<\/script>/
	)?.[1];
	expect(code, 'inline script in src/app.html').toBeDefined();
	new Function(code!)();
}

function denyStorage() {
	const denied = () => {
		throw new DOMException('Access is denied for this document.', 'SecurityError');
	};
	vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied });
}

describe('colour theme', () => {
	beforeEach(() => {
		localStorage.clear();
		systemListeners = new Set();
		vi.stubGlobal('matchMedia', (query: string) => ({
			get matches() {
				return query === `(prefers-color-scheme: ${systemTheme})`;
			},
			addEventListener: (_: 'change', listener: () => void) => systemListeners.add(listener),
			removeEventListener: (_: 'change', listener: () => void) => systemListeners.delete(listener)
		}));
	});

	afterEach(() => {
		stop?.();
		stop = undefined;
		vi.unstubAllGlobals();
		root.removeAttribute('data-theme');
	});

	it.each([
		[null, 'dark', 'dark'],
		[null, 'light', 'light'],
		['light', 'dark', 'light'],
		['dark', 'light', 'dark'],
		['purple', 'dark', 'dark']
	] as const)(
		'shows stored "%s" on a %s system as %s from the start',
		(stored, system, expected) => {
			prepare(stored, system);
			runInlineScript();
			expect(root.dataset.theme).toBe(expected);
			// The module must agree with the script, otherwise the page flashes after hydration.
			stop = initializeTheme();
			expect(getTheme().active).toBe(expected);
			expect(root.dataset.theme).toBe(expected);
		}
	);

	it('remembers a theme and forgets it again with the system', () => {
		prepare(null, 'light');
		stop = initializeTheme();
		expect(getTheme().choice).toBe('system');

		chooseTheme('dark');
		expect(getTheme()).toMatchObject({ choice: 'dark', active: 'dark' });
		expect(root.dataset.theme).toBe('dark');
		expect(localStorage.getItem('lilly-theme')).toBe('dark');

		chooseTheme('system');
		expect(getTheme()).toMatchObject({ choice: 'system', active: 'light' });
		expect(root.dataset.theme).toBe('light');
		expect(localStorage.getItem('lilly-theme')).toBeNull();
	});

	it('follows the system only while no theme is chosen', () => {
		prepare(null, 'light');
		stop = initializeTheme();
		changeSystem('dark');
		expect(root.dataset.theme).toBe('dark');

		chooseTheme('light');
		changeSystem('light');
		changeSystem('dark');
		expect(root.dataset.theme).toBe('light');

		// The change was noticed all the same.
		chooseTheme('system');
		expect(root.dataset.theme).toBe('dark');
	});

	it('takes over the choice of another tab', () => {
		prepare(null, 'light');
		stop = initializeTheme();
		chooseInOtherTab('dark');
		expect(getTheme().choice).toBe('dark');
		expect(root.dataset.theme).toBe('dark');

		chooseInOtherTab('light', 'something-else');
		expect(getTheme().choice).toBe('dark');

		// Deleting the website data clears the whole storage: the event then names no key.
		chooseInOtherTab(null, null);
		expect(getTheme().choice).toBe('system');
		expect(root.dataset.theme).toBe('light');
	});

	it('changes the theme of the open page even if the browser denies the storage', () => {
		prepare(null, 'light');
		denyStorage();
		runInlineScript();
		expect(root.dataset.theme).toBe('light');
		stop = initializeTheme();

		chooseTheme('dark');
		expect(getTheme().choice).toBe('dark');
		expect(root.dataset.theme).toBe('dark');
		chooseTheme('system');
		expect(root.dataset.theme).toBe('light');
	});

	it('ignores the system and other tabs after it was stopped', () => {
		prepare(null, 'light');
		initializeTheme()();
		changeSystem('dark');
		chooseInOtherTab('dark');
		expect(getTheme().choice).toBe('system');
		expect(root.dataset.theme).toBe('light');
	});
});
