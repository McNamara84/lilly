import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import WarningsPage from '../src/routes/admin/warnings/+page.svelte';
import type { AdminWarnings } from '#lib/api/admin.js';
import { getAdminWarnings, loadAdminWarnings } from '#lib/stores/admin-warnings.svelte.js';

vi.mock('$app/paths', () => ({
	resolve: (path: string, parameters?: Record<string, string>) =>
		path.replace('[id]', parameters?.id ?? '')
}));

const EMPTY: AdminWarnings = { setup: [], feedback_deliveries: [], series: [] };
const delivery = {
	id: 7,
	recipient_name: 'Admina',
	category: 'bug' as const,
	failure: 'rejected',
	attempts: 1,
	retryable: true,
	submitted_at: '2026-12-26T10:00:00Z'
};
const series = {
	series_name: 'Prüfserie',
	series_slug: 'pruefserie',
	import_job_id: 12,
	import_failed: false,
	error_message: null,
	findings: [{ code: 'gap', severity: 'blocking' as const, message: 'Not listed: 3–4' }],
	checked_at: '2026-12-26T06:00:00Z'
};

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = null) =>
	new Response(body === null ? null : JSON.stringify(body), { status });

async function show(warnings: AdminWarnings) {
	fetchMock.mockResolvedValueOnce(answer(200, warnings));
	await loadAdminWarnings();
	render(WarningsPage);
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('admin warnings page', () => {
	it('says when there is nothing to do', async () => {
		await show(EMPTY);
		expect(screen.getByTestId('empty-state')).toHaveTextContent('Zurzeit gibt es keine Hinweise.');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('names the settings that the operator should complete', async () => {
		await show({
			...EMPTY,
			setup: ['imprint_missing', 'passkeys_disabled', 'privacy_version_ignored']
		});
		const [imprint, passkeys, version] = screen.getAllByTestId('setup-warning');
		expect(imprint).toHaveTextContent(/Impressum fehlt/);
		for (const name of ['IMPRINT_OPERATOR_NAME', 'IMPRINT_ADDRESS', 'IMPRINT_EMAIL'])
			expect(imprint).toHaveTextContent(name);
		expect(passkeys).toHaveTextContent(/Passkeys sind abgeschaltet/);
		for (const name of ['WEBAUTHN_RP_ID', 'WEBAUTHN_ALLOWED_ORIGINS'])
			expect(passkeys).toHaveTextContent(name);
		expect(version).toHaveTextContent(/PRIVACY_POLICY_VERSION hat keine Wirkung/);
		expect(getAdminWarnings().count).toBe(3);
		expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
	});

	it('explains incomplete sources and failed imports', async () => {
		await show({
			...EMPTY,
			series: [
				series,
				{
					...series,
					series_slug: 'zweite',
					import_failed: true,
					error_message: 'Failed to fetch issue list',
					findings: []
				},
				{
					...series,
					series_slug: 'dritte',
					findings: [
						{
							edition_name: '2. Auflage',
							code: 'unknown_novel',
							severity: 'blocking',
							message: 'No record for 7'
						}
					]
				}
			]
		});
		const [incomplete, failed, edition] = screen.getAllByTestId('series-warning');
		expect(edition).toHaveTextContent(
			'2. Auflage, Unbekannter Roman. Technische Details: No record for 7'
		);
		expect(incomplete).toHaveTextContent(
			'Lücke in der Nummernfolge. Technische Details: Not listed: 3–4'
		);
		expect(incomplete).toHaveTextContent('Die Serie bleibt sichtbar.');
		expect(incomplete.querySelector('a')).toHaveAttribute('href', '/admin/import/12');
		expect(failed).toHaveTextContent(
			'Der letzte Import ist fehlgeschlagen. Technische Details: Failed to fetch issue list'
		);
		expect(screen.getByText('Failed to fetch issue list')).toHaveAttribute('lang', 'en');
		expect(screen.getByText('No record for 7')).toHaveAttribute('lang', 'en');
	});

	it('sends a failed feedback mail again and updates the list', async () => {
		await show({ ...EMPTY, feedback_deliveries: [delivery] });
		expect(screen.getByTestId('feedback-warning')).toHaveTextContent(
			'Der Mailserver hat die Nachricht abgelehnt.'
		);
		fetchMock.mockResolvedValueOnce(answer(204)).mockResolvedValueOnce(answer(200, EMPTY));
		await userEvent.click(screen.getByRole('button', { name: 'Mail an Admina erneut senden' }));
		await waitFor(() => expect(screen.queryByTestId('feedback-warning')).not.toBeInTheDocument());
		expect(fetchMock.mock.calls[1]).toEqual([
			'/api/v1/admin/feedback-deliveries/7/retry',
			{ method: 'POST', credentials: 'same-origin' }
		]);
		expect(screen.getByRole('status')).toHaveTextContent(
			'Die Mail an Admina wird erneut gesendet.'
		);
	});

	it('keeps a mail that cannot be repeated', async () => {
		await show({
			...EMPTY,
			feedback_deliveries: [
				delivery,
				{ ...delivery, id: 8, category: null, failure: 'expired', attempts: 6, retryable: false }
			]
		});
		expect(screen.getAllByTestId('retry-delivery')).toHaveLength(1);
		expect(screen.getAllByTestId('feedback-warning')[1]).toHaveTextContent(
			/Ohne Kategorie.*6 Versuche.*Aufbewahrungsfrist gelöscht/
		);
		fetchMock
			.mockResolvedValueOnce(answer(409, { error: 'conflict' }))
			.mockResolvedValueOnce(answer(200, { ...EMPTY, feedback_deliveries: [delivery] }));
		await userEvent.click(screen.getByTestId('retry-delivery'));
		await waitFor(() =>
			expect(screen.getByRole('status')).toHaveTextContent('konnte nicht erneut gesendet werden')
		);
		expect(screen.getByTestId('retry-delivery')).toBeEnabled();
	});

	it('offers another attempt when the warnings cannot be loaded', async () => {
		fetchMock.mockResolvedValueOnce(answer(500, { error: 'internal' }));
		await loadAdminWarnings();
		render(WarningsPage);
		expect(screen.getByRole('alert')).toHaveTextContent(
			'Die Hinweise konnten nicht geladen werden.'
		);
		fetchMock.mockResolvedValueOnce(answer(200, EMPTY));
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
	});
});
