import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ThemeMenu from '#lib/components/navigation/ThemeMenu.svelte';
import { chooseTheme, initializeTheme } from '#lib/theme.svelte.js';

let stop: () => void;

async function openMenu() {
	render(ThemeMenu);
	const user = userEvent.setup();
	await user.click(screen.getByTestId('theme-button'));
	return user;
}

describe('ThemeMenu', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.stubGlobal('matchMedia', () => ({
			matches: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn()
		}));
		stop = initializeTheme();
	});

	afterEach(() => {
		stop();
		vi.unstubAllGlobals();
	});

	it('names the current choice on a closed button', () => {
		render(ThemeMenu);
		const button = screen.getByRole('button', { name: 'Farbschema, aktuell System' });
		expect(button).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByTestId('theme-menu')).not.toBeInTheDocument();
	});

	it('offers three choices and focuses the current one', async () => {
		chooseTheme('light');
		await openMenu();
		expect(screen.getByTestId('theme-button')).toHaveAttribute('aria-expanded', 'true');
		const menu = screen.getByRole('dialog', { name: 'Farbschema' });
		expect(menu).toBe(screen.getByTestId('theme-menu'));
		expect(
			within(menu)
				.getAllByRole('radio')
				.map((radio) => (radio as HTMLInputElement).labels?.[0].textContent?.trim())
		).toEqual(['System', 'Hell', 'Dunkel']);
		const current = within(menu).getByRole('radio', { name: 'Hell' });
		expect(current).toBeChecked();
		expect(current).toHaveFocus();
	});

	it('applies a choice at once and stays open', async () => {
		const user = await openMenu();
		await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
		expect(document.documentElement.dataset.theme).toBe('dark');
		expect(screen.getByRole('radio', { name: 'Dunkel' })).toBeChecked();
		expect(screen.getByRole('button', { name: 'Farbschema, aktuell Dunkel' })).toHaveAttribute(
			'aria-expanded',
			'true'
		);
	});

	it('returns to the button with Escape', async () => {
		const user = await openMenu();
		await user.keyboard('{Escape}');
		expect(screen.queryByTestId('theme-menu')).not.toBeInTheDocument();
		expect(screen.getByTestId('theme-button')).toHaveFocus();
	});

	it('closes with a second press of the button', async () => {
		const user = await openMenu();
		await user.click(screen.getByTestId('theme-button'));
		expect(screen.queryByTestId('theme-menu')).not.toBeInTheDocument();
	});

	it('closes with a click beside it', async () => {
		const user = await openMenu();
		await user.click(document.body);
		expect(screen.queryByTestId('theme-menu')).not.toBeInTheDocument();
	});

	it('closes when the tab key leads out of it', async () => {
		const user = await openMenu();
		const next = document.body.appendChild(document.createElement('button'));
		await user.tab();
		expect(next).toHaveFocus();
		expect(screen.queryByTestId('theme-menu')).not.toBeInTheDocument();
		next.remove();
	});
});
