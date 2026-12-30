import { untrack } from 'svelte';

export type ThemeChoice = 'system' | 'light' | 'dark';

/** Also read by the script in `src/app.html`. */
export const THEME_KEY = 'lilly-theme';

let choice = $state<ThemeChoice>('system');
let systemIsDark = $state(false);

function activeTheme(): 'light' | 'dark' {
	if (choice !== 'system') return choice;
	return systemIsDark ? 'dark' : 'light';
}

function storedChoice(): ThemeChoice {
	try {
		const stored = localStorage.getItem(THEME_KEY);
		return stored === 'light' || stored === 'dark' ? stored : 'system';
	} catch {
		return 'system';
	}
}

function show() {
	document.documentElement.setAttribute('data-theme', activeTheme());
}

export function getTheme(): { readonly choice: ThemeChoice; readonly active: 'light' | 'dark' } {
	return {
		get choice() {
			return choice;
		},
		get active() {
			return activeTheme();
		}
	};
}

export function chooseTheme(next: ThemeChoice): void {
	choice = next;
	show();
	try {
		if (next === 'system') localStorage.removeItem(THEME_KEY);
		else localStorage.setItem(THEME_KEY, next);
	} catch {
		// The browser denies the storage: the choice is valid until the page is closed.
	}
}

/** Follows the system and other tabs. Returns the function that stops it. */
export function initializeTheme(): () => void {
	const system = window.matchMedia('(prefers-color-scheme: dark)');

	function followSystem() {
		systemIsDark = system.matches;
		show();
	}

	function followOtherTabs(event: StorageEvent) {
		// Without a key the whole storage was cleared.
		if (event.key !== THEME_KEY && event.key !== null) return;
		choice = storedChoice();
		show();
	}

	// An effect that calls this must not run again with every change: it would read the storage again.
	untrack(() => {
		choice = storedChoice();
		followSystem();
	});
	system.addEventListener('change', followSystem);
	window.addEventListener('storage', followOtherTabs);
	return () => {
		system.removeEventListener('change', followSystem);
		window.removeEventListener('storage', followOtherTabs);
	};
}
