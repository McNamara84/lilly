import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ListSharePanel from '../src/lib/components/trade/ListSharePanel.svelte';

const mocks = vi.hoisted(() => ({ fetchListShares: vi.fn(), updateListShare: vi.fn() }));

vi.mock('#lib/api/list-shares.js', () => ({
	fetchListShares: (...args: unknown[]) => mocks.fetchListShares(...args),
	updateListShare: (...args: unknown[]) => mocks.updateListShare(...args)
}));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const off = { enabled: false, show_edition: false, show_condition: false, token: null };

async function openPanel(list: 'wanted' | 'trade') {
	const user = userEvent.setup();
	render(ListSharePanel, { list });
	await user.click(screen.getByTestId('list-share-summary'));
	await screen.findByTestId('list-share-enabled');
	return user;
}

describe('list share panel', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.fetchListShares.mockResolvedValue({ wanted: off, trade: off });
	});

	it('is off by default and explains what stays private', async () => {
		await openPanel('trade');

		expect(screen.getByTestId('list-share-summary')).toHaveTextContent(
			'Tauschliste per Link teilen – aus'
		);
		expect(screen.getByTestId('list-share-enabled')).not.toBeChecked();
		expect(screen.getByTestId('list-share-edition')).not.toBeChecked();
		expect(screen.getByTestId('list-share-condition')).not.toBeChecked();
		expect(screen.queryByTestId('list-share-link')).not.toBeInTheDocument();
		expect(screen.getByTestId('list-share-panel')).toHaveTextContent(
			'Notizen, Fotos und deine E-Mail-Adresse werden nie gezeigt'
		);
	});

	it('enables the trade list with the chosen details and offers the link', async () => {
		mocks.updateListShare.mockResolvedValue({
			enabled: true,
			show_edition: false,
			show_condition: true,
			token: 'secret'
		});
		const user = await openPanel('trade');
		const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

		await user.click(screen.getByLabelText('Link aktivieren'));
		await user.click(screen.getByLabelText('Zustand anzeigen'));
		expect(mocks.updateListShare).not.toHaveBeenCalled();
		await user.click(screen.getByTestId('list-share-save'));

		const link = `${window.location.origin}/shared/secret`;
		expect(await screen.findByTestId('list-share-link')).toHaveValue(link);
		expect(mocks.updateListShare).toHaveBeenCalledWith('trade', {
			enabled: true,
			show_edition: false,
			show_condition: true
		});
		expect(screen.getByTestId('list-share-message')).toHaveTextContent('Freigabe gespeichert.');
		expect(screen.getByTestId('list-share-summary')).toHaveTextContent('aktiv');
		expect(screen.getByTestId('list-share-open')).toHaveAttribute('href', '/shared/secret');

		await user.click(screen.getByTestId('list-share-copy'));
		expect(writeText).toHaveBeenCalledWith(link);
		expect(screen.getByTestId('list-share-message')).toHaveTextContent('Link kopiert.');
	});

	it('publishes the edition only after the owner chose it', async () => {
		mocks.updateListShare.mockResolvedValue({
			enabled: true,
			show_edition: true,
			show_condition: false,
			token: 'secret'
		});
		const user = await openPanel('wanted');

		await user.click(screen.getByLabelText('Link aktivieren'));
		await user.click(screen.getByLabelText('Auflage anzeigen'));
		await user.click(screen.getByTestId('list-share-save'));

		expect(await screen.findByTestId('list-share-link')).toBeInTheDocument();
		expect(mocks.updateListShare).toHaveBeenCalledWith('wanted', {
			enabled: true,
			show_edition: true,
			show_condition: false
		});
		expect(screen.getByTestId('list-share-edition')).toBeChecked();
	});

	it('selects the link when the clipboard is unavailable', async () => {
		mocks.fetchListShares.mockResolvedValue({
			wanted: { ...off, enabled: true, token: 'secret' },
			trade: off
		});
		const user = await openPanel('wanted');
		vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

		await user.click(screen.getByTestId('list-share-copy'));

		await waitFor(() =>
			expect(screen.getByTestId('list-share-message')).toHaveTextContent('Bitte kopiere')
		);
		const input = screen.getByTestId<HTMLInputElement>('list-share-link');
		expect(input.selectionEnd).toBe(input.value.length);
	});

	it('disables the wanted list and never offers a condition for it', async () => {
		mocks.fetchListShares.mockResolvedValue({
			wanted: { enabled: true, show_edition: true, show_condition: false, token: 'secret' },
			trade: off
		});
		mocks.updateListShare.mockResolvedValue({ ...off, show_edition: true });
		const user = await openPanel('wanted');

		expect(screen.getByTestId('list-share-summary')).toHaveTextContent('Wunschliste');
		expect(screen.getByTestId('list-share-edition')).toBeChecked();
		expect(screen.queryByTestId('list-share-condition')).not.toBeInTheDocument();
		await user.click(screen.getByTestId('list-share-enabled'));
		await user.click(screen.getByTestId('list-share-save'));

		await waitFor(() => expect(screen.queryByTestId('list-share-link')).not.toBeInTheDocument());
		expect(mocks.updateListShare).toHaveBeenCalledWith('wanted', {
			enabled: false,
			show_edition: true,
			show_condition: false
		});
		expect(screen.getByTestId('list-share-message')).toHaveTextContent(
			'Der Link ist abgeschaltet.'
		);
	});

	it.each([
		[new UserError('Nicht verfügbar'), 'Nicht verfügbar'],
		['offline', 'Die Freigabe konnte nicht geladen werden.']
	])('reports loading failures', async (cause, expected) => {
		mocks.fetchListShares.mockRejectedValue(cause);
		render(ListSharePanel, { list: 'wanted' });

		expect(await screen.findByTestId('list-share-error')).toHaveTextContent(expected);
		expect(screen.queryByTestId('list-share-save')).not.toBeInTheDocument();
	});

	it.each([
		[new UserError('Zu viele Anfragen'), 'Zu viele Anfragen'],
		['offline', 'Die Freigabe konnte nicht gespeichert werden.']
	])('keeps the unsaved choice when saving fails', async (cause, expected) => {
		mocks.updateListShare.mockRejectedValue(cause);
		const user = await openPanel('trade');

		await user.click(screen.getByTestId('list-share-enabled'));
		await user.click(screen.getByTestId('list-share-save'));

		expect(await screen.findByTestId('list-share-error')).toHaveTextContent(expected);
		expect(screen.getByTestId('list-share-enabled')).toBeChecked();
		expect(screen.getByTestId('list-share-summary')).toHaveTextContent('aus');
	});
});
