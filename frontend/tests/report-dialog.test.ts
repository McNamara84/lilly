import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ReportDialog from '../src/lib/components/reports/ReportDialog.svelte';
import { ReportError } from '../src/lib/api/reports';
import { COMMENT_REASONS } from '../src/lib/reports/reasons';
import { stubDialogs } from './fixtures/dialog';

const offline = vi.hoisted(() => ({ online: true }));
vi.mock('#lib/offline/status.svelte.js', () => ({ getOfflineStatus: () => offline }));

const send = vi.fn();
const onclose = vi.fn();
const props = {
	heading: 'Kommentar melden',
	hint: 'Admins prüfen den Kommentar.',
	done: 'Danke!',
	reasons: COMMENT_REASONS,
	send,
	onclose
};
const submit = () => userEvent.click(screen.getByTestId('report-submit'));

beforeEach(() => {
	stubDialogs();
	offline.online = true;
	send.mockReset().mockResolvedValue(undefined);
	onclose.mockReset();
});

describe('report dialog', () => {
	it('opens as a named dialog with a list of reasons', () => {
		render(ReportDialog, { props });
		const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: 'Kommentar melden' });
		expect(dialog.open).toBe(true);
		expect(dialog).toHaveAccessibleDescription('Admins prüfen den Kommentar.');
		expect(screen.getByRole('group', { name: 'Warum meldest du das?' })).toBeInTheDocument();
		expect(screen.getAllByRole('radio')).toHaveLength(COMMENT_REASONS.length);
		expect(screen.getByTestId('report-note')).toHaveAttribute('maxlength', '500');
	});

	it('needs a reason and leads back to the choice', async () => {
		render(ReportDialog, { props });
		await submit();
		expect(send).not.toHaveBeenCalled();
		expect(screen.getByTestId('report-reason-error')).toHaveTextContent('Bitte wähle einen Grund.');
		expect(screen.getByTestId('report-reason-insult')).toHaveFocus();

		await userEvent.click(screen.getByLabelText('Werbung oder Spam'));
		expect(screen.queryByTestId('report-reason-error')).not.toBeInTheDocument();
		await submit();
		expect(send).toHaveBeenCalledExactlyOnceWith('spam', null);
	});

	it('sends the trimmed note once and confirms the report', async () => {
		const pending = Promise.withResolvers<void>();
		send.mockReturnValue(pending.promise);
		render(ReportDialog, { props });
		await userEvent.click(screen.getByLabelText('Etwas anderes'));
		await userEvent.type(screen.getByTestId('report-note'), '  Bitte ansehen  ');
		await submit();
		expect(screen.getByTestId('report-submit')).toBeDisabled();
		await submit();
		pending.resolve();

		expect(await screen.findByTestId('report-done')).toHaveTextContent('Danke!');
		expect(send).toHaveBeenCalledExactlyOnceWith('other', 'Bitte ansehen');
		await waitFor(() => expect(screen.getByTestId('report-close')).toHaveFocus());
		await userEvent.click(screen.getByTestId('report-close'));
		expect(onclose).toHaveBeenCalledOnce();
	});

	it.each([
		[new ReportError('Bitte warte eine Minute.'), 'Bitte warte eine Minute.'],
		['untyped failure', 'Die Meldung konnte nicht gesendet werden.']
	])('keeps the input after a failure (%s)', async (cause, text) => {
		send.mockRejectedValueOnce(cause);
		render(ReportDialog, { props });
		await userEvent.click(screen.getByLabelText('Werbung oder Spam'));
		await userEvent.type(screen.getByTestId('report-note'), 'Text');
		await submit();
		expect(await screen.findByTestId('report-error')).toHaveTextContent(text);
		expect(screen.getByTestId('report-note')).toHaveValue('Text');

		await submit();
		expect(await screen.findByTestId('report-done')).toBeInTheDocument();
	});

	it('treats an earlier report as done', async () => {
		send.mockRejectedValueOnce(new ReportError('Schon gemeldet.', 'already_reported'));
		render(ReportDialog, { props });
		await userEvent.click(screen.getByLabelText('Werbung oder Spam'));
		await submit();
		expect(await screen.findByTestId('report-done')).toHaveTextContent('Schon gemeldet.');
	});

	it('needs a connection and can be cancelled', async () => {
		offline.online = false;
		render(ReportDialog, { props });
		expect(screen.getByTestId('report-submit')).toBeDisabled();
		expect(screen.getByTestId('report-offline')).toHaveTextContent('Du bist offline.');
		await userEvent.click(screen.getByTestId('report-cancel'));
		expect(onclose).toHaveBeenCalledOnce();
		expect(send).not.toHaveBeenCalled();
	});
});
