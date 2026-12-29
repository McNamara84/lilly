import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { createRawSnippet } from 'svelte';
import ConfirmDialog from '../src/lib/components/ui/ConfirmDialog.svelte';
import { forceClosed, pressEscape } from './fixtures/dialog';

const onconfirm = vi.fn();
const onclose = vi.fn();
const props = {
	heading: 'Foto löschen?',
	confirm_label: 'Foto löschen',
	onconfirm,
	onclose,
	children: createRawSnippet(() => ({ render: () => '<p>Das Foto ist danach weg.</p>' }))
};

beforeEach(() => {
	onconfirm.mockReset();
	onclose.mockReset();
});

describe('confirmation dialog', () => {
	it('explains the action and starts on the harmless button', () => {
		render(ConfirmDialog, { props });
		const dialog = screen.getByRole<HTMLDialogElement>('alertdialog', { name: 'Foto löschen?' });
		expect(dialog.open).toBe(true);
		expect(dialog).toHaveAccessibleDescription('Das Foto ist danach weg.');
		expect(screen.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
		expect(screen.getByTestId('confirm-button')).toHaveAccessibleName('Foto löschen');
	});

	it('runs the action once and stays open until it is done', async () => {
		const pending = Promise.withResolvers<void>();
		onconfirm.mockReturnValue(pending.promise);
		render(ConfirmDialog, { props });

		await userEvent.dblClick(screen.getByTestId('confirm-button'));
		expect(onconfirm).toHaveBeenCalledOnce();
		expect(screen.getByTestId('confirm-button')).toBeDisabled();
		expect(screen.getByTestId('cancel-button')).toBeDisabled();
		await pressEscape(screen.getByTestId('confirm-dialog'));
		expect(onclose).not.toHaveBeenCalled();

		pending.resolve();
		await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
	});

	it('reopens when the browser closes it during the action', async () => {
		const pending = Promise.withResolvers<void>();
		onconfirm.mockReturnValue(pending.promise);
		render(ConfirmDialog, { props });
		await userEvent.click(screen.getByTestId('confirm-button'));

		await forceClosed(screen.getByTestId('confirm-dialog'));
		expect(screen.getByTestId<HTMLDialogElement>('confirm-dialog').open).toBe(true);
		expect(onclose).not.toHaveBeenCalled();

		pending.resolve();
		await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
	});

	it('stays open and explains a failure', async () => {
		onconfirm.mockRejectedValue(new Error('Kein Netz'));
		render(ConfirmDialog, { props });
		await userEvent.click(screen.getByTestId('confirm-button'));

		expect(await screen.findByRole('alert')).toHaveTextContent('Kein Netz');
		expect(screen.getByTestId('confirm-button')).toBeEnabled();
		expect(screen.getByTestId('confirm-button')).toHaveFocus();
		expect(onclose).not.toHaveBeenCalled();
	});

	it.each([
		['the cancel button', () => userEvent.click(screen.getByTestId('cancel-button'))],
		['Escape', () => pressEscape(screen.getByTestId('confirm-dialog'))]
	])('changes nothing after %s', async (_name, leave) => {
		render(ConfirmDialog, { props: { ...props, cancel_label: 'Foto behalten' } });
		expect(screen.getByTestId('cancel-button')).toHaveTextContent('Foto behalten');
		await leave();
		expect(onclose).toHaveBeenCalledOnce();
		expect(onconfirm).not.toHaveBeenCalled();
	});
});
