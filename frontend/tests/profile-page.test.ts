import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, UserError } from '#lib/errors/index.js';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { userEvent } from '@testing-library/user-event';
import ProfilePage from '../src/routes/profile/+page.svelte';
import { activateWaitingServiceWorker, initializePwaLifecycle } from '#lib/offline/pwa.svelte.js';
import { mockWaitingUpdate } from './fixtures/pwa-update';
import { noRatings } from './fixtures/ratings';
import { photoFile, stubImageDecoder } from './fixtures/image';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';

const passkeys = vi.hoisted(() => ({ supported: vi.fn(() => true), confirm: vi.fn() }));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: passkeys.supported }));
vi.mock('#lib/passkeys/ceremonies.js', () => ({ confirmWithPasskey: passkeys.confirm }));

const mockGetAuthState = vi.fn();
const mockFetchOwnProfile = vi.fn();
const mockUpdateProfile = vi.fn();
const mockUpdateVisibility = vi.fn();
const mockUploadAvatar = vi.fn();
const mockDeleteAvatar = vi.fn();
const mockFetchPrivacyConsents = vi.fn();
const mockFetchPhotoPolicy = vi.fn();
const mockSetUser = vi.fn();
const mockDeactivateAccountLocally = vi.fn();
const mockFetchDeletionOptions = vi.fn();
const mockRequestAccountDeletion = vi.fn();
const mockReauthenticateWithPassword = vi.fn();
const mockGoto = vi.fn();
const mockOfflineStatus = { online: true };
const fetchStats = vi.fn();
const fetchProgress = vi.fn();
vi.mock('#lib/api/collection.js', () => ({ fetchCollectionStats: () => fetchStats() }));
vi.mock('#lib/api/reading.js', () => ({ fetchReadingProgress: () => fetchProgress() }));

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState(),
	setUser: (...args: unknown[]) => mockSetUser(...args),
	deactivateAccountLocally: (...args: unknown[]) => mockDeactivateAccountLocally(...args)
}));

vi.mock('#lib/offline/status.svelte.js', () => ({
	getOfflineStatus: () => mockOfflineStatus
}));

vi.mock('#lib/api/profile.js', () => ({
	fetchOwnProfile: (...args: unknown[]) => mockFetchOwnProfile(...args),
	updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
	uploadAvatar: (...args: unknown[]) => mockUploadAvatar(...args),
	deleteAvatar: (...args: unknown[]) => mockDeleteAvatar(...args),
	updateVisibility: (...args: unknown[]) => mockUpdateVisibility(...args)
}));

vi.mock('#lib/api/media.js', () => ({
	DEFAULT_PHOTO_POLICY: {
		allowed_media_types: ['image/jpeg', 'image/png', 'image/webp'],
		max_upload_bytes: 5 * 1024 * 1024,
		max_photos: 4,
		max_edge: 2048
	},
	fetchPhotoPolicy: (...args: unknown[]) => mockFetchPhotoPolicy(...args)
}));

vi.mock('#lib/api/auth.js', () => ({
	fetchPrivacyConsents: (...args: unknown[]) => mockFetchPrivacyConsents(...args),
	startOAuth: vi.fn()
}));

vi.mock('#lib/api/account-erasure.js', () => ({
	fetchAccountDeletionOptions: (...args: unknown[]) => mockFetchDeletionOptions(...args),
	requestAccountDeletion: (...args: unknown[]) => mockRequestAccountDeletion(...args),
	reauthenticateWithPassword: (...args: unknown[]) => mockReauthenticateWithPassword(...args),
	availableOAuthMethods: (options: { google: boolean; github: boolean }) =>
		(['google', 'github'] as const).filter((provider) => options[provider])
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn((...args: unknown[]) => mockGoto(...args)) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const profile = {
	id: 7,
	email: 'sammler@example.com',
	display_name: 'Sammler',
	avatar_url: null,
	location: 'Berlin',
	profile_public: false,
	collection_public: false,
	rating_summary: noRatings,
	created_at: '2026-01-01T00:00:00'
};

function authedState() {
	return {
		isAuthenticated: true,
		isLoading: false,
		user: {
			id: 7,
			email: profile.email,
			display_name: profile.display_name,
			email_verified: true,
			role: 'user' as const
		}
	};
}

describe('Profile Page', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each(['validation', 'server'] as const)(
		'protects unsaved profile values after a %s failure',
		async (failure) => {
			const update = mockWaitingUpdate();
			initializePwaLifecycle();
			render(ProfilePage);
			const input = await screen.findByLabelText('Anzeigename');
			await fireEvent.input(input, {
				target: { value: failure === 'validation' ? 'x' : 'Unsaved name' }
			});
			if (failure === 'server') mockUpdateProfile.mockRejectedValueOnce(new Error('Save failed'));
			await userEvent.click(screen.getByTestId('save-profile'));
			if (failure === 'server')
				await screen.findByText(/^Die Profildaten konnten nicht gespeichert werden\./);
			else expect(mockUpdateProfile).not.toHaveBeenCalled();
			await activateWaitingServiceWorker();
			expect(update.confirm).toHaveBeenCalledOnce();
			expect(update.postMessage).not.toHaveBeenCalled();
			expect(input).toHaveValue(failure === 'validation' ? 'x' : 'Unsaved name');
		}
	);

	it('protects an in-flight profile save and permits an update after persistence succeeds', async () => {
		const update = mockWaitingUpdate();
		initializePwaLifecycle();
		const saved = Promise.withResolvers<typeof profile>();
		mockUpdateProfile.mockReturnValueOnce(saved.promise);
		render(ProfilePage);
		await fireEvent.input(await screen.findByLabelText('Ort oder Region (optional)'), {
			target: { value: 'Hamburg' }
		});
		await userEvent.click(screen.getByTestId('save-profile'));
		expect(screen.getByTestId('save-profile')).toBeDisabled();
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).not.toHaveBeenCalled();
		saved.resolve({ ...profile, location: 'Hamburg' });
		await screen.findByText('Profildaten gespeichert.');
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});

	it('protects a newly entered location and releases it when the edit is reverted', async () => {
		const update = mockWaitingUpdate();
		initializePwaLifecycle();
		mockFetchOwnProfile.mockResolvedValueOnce({ ...profile, location: null });
		render(ProfilePage);
		const input = await screen.findByLabelText('Ort oder Region (optional)');
		await fireEvent.input(input, { target: { value: 'Hamburg' } });
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).not.toHaveBeenCalled();
		await fireEvent.input(input, { target: { value: '' } });
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});
	it('waits for authentication to finish before loading an editable profile', async () => {
		mockGetAuthState.mockReturnValue({ ...authedState(), isLoading: true });
		render(ProfilePage);
		await tick();
		expect(mockFetchOwnProfile).not.toHaveBeenCalled();
	});

	beforeEach(() => {
		vi.clearAllMocks();
		mockOfflineStatus.online = true;
		fetchStats.mockResolvedValue({ total_owned: 3, total_wanted: 2, series_stats: [] });
		fetchProgress.mockResolvedValue([{ read_count: 2 }, { read_count: 4 }]);
		window.history.replaceState(null, '', '/');
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchOwnProfile.mockResolvedValue({ ...profile });
		mockUpdateProfile.mockResolvedValue({ ...profile });
		mockUploadAvatar.mockResolvedValue({
			...profile,
			avatar_url: '/api/v1/users/7/avatar'
		});
		mockDeleteAvatar.mockResolvedValue(undefined);
		mockFetchPhotoPolicy.mockResolvedValue({
			allowed_media_types: ['image/jpeg', 'image/png', 'image/webp'],
			max_upload_bytes: 5 * 1024 * 1024,
			max_photos: 4,
			max_edge: 2048
		});
		mockFetchPrivacyConsents.mockResolvedValue([
			{
				policy_version: 'test-v1',
				consented_at: '2026-01-01T00:00:00',
				registration_method: 'password'
			}
		]);
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: true,
			password: true,
			google: false,
			github: false,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		mockRequestAccountDeletion.mockResolvedValue({ status: 'scheduled' });
		mockDeactivateAccountLocally.mockResolvedValue(undefined);
		HTMLDialogElement.prototype.showModal = function () {
			this.setAttribute('open', '');
		};
		HTMLDialogElement.prototype.close = function () {
			this.removeAttribute('open');
		};
	});

	it('requires the exact phrase and purges local data after scheduling deletion', async () => {
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		const confirmation = screen.getByTestId('account-deletion-confirmation');
		const submit = screen.getByTestId('confirm-account-deletion');
		expect(submit).toBeDisabled();
		await user.type(confirmation, 'KONTO LÖSCHEN');
		expect(submit).toBeEnabled();
		await user.click(submit);

		await waitFor(() => expect(mockRequestAccountDeletion).toHaveBeenCalledWith('KONTO LÖSCHEN'));
		expect(mockReauthenticateWithPassword).not.toHaveBeenCalled();
		expect(mockDeactivateAccountLocally).toHaveBeenCalledOnce();
		expect(mockGoto).toHaveBeenCalledWith('/account/deletion');
	});

	it('returns to the data export after OAuth confirmation using a fixed internal destination', async () => {
		window.history.replaceState(null, '', '/profile?reauth=success');
		sessionStorage.setItem('lilly-reauth-return', 'account/data-export');
		render(ProfilePage);
		await waitFor(() => expect(mockGoto).toHaveBeenCalledWith('/account/data-export'));
		expect(sessionStorage.getItem('lilly-reauth-return')).toBeNull();
	});

	it('does not reuse an export return flag after a cancelled OAuth flow', async () => {
		sessionStorage.setItem('lilly-reauth-return', 'account/data-export');
		render(ProfilePage);
		await tick();
		expect(mockGoto).not.toHaveBeenCalledWith('/account/data-export');
		expect(sessionStorage.getItem('lilly-reauth-return')).toBeNull();
	});

	it('refreshes reauthentication choices when recent authentication expires in the dialog', async () => {
		const recentAuthError = Object.assign(new Error('Recent authentication required'), {
			code: 'RECENT_AUTH_REQUIRED'
		});
		mockRequestAccountDeletion.mockRejectedValueOnce(recentAuthError);
		mockFetchDeletionOptions
			.mockResolvedValueOnce({
				recent_authentication: true,
				password: true,
				google: false,
				github: false,
				confirmation_phrase: 'KONTO LÖSCHEN',
				grace_days: 7
			})
			.mockResolvedValueOnce({
				recent_authentication: false,
				password: true,
				google: false,
				github: false,
				confirmation_phrase: 'KONTO LÖSCHEN',
				grace_days: 7
			});
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));

		expect(await screen.findByText('Anmeldung erneut bestätigen')).toBeInTheDocument();
		expect(screen.getByLabelText('Passwort')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent(/Bitte bestätige deine Anmeldung erneut/);
	});

	it('reauthenticates with the password before scheduling deletion', async () => {
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: false,
			password: true,
			google: false,
			github: false,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.type(screen.getByLabelText('Passwort'), 'very secret');
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));

		await waitFor(() =>
			expect(mockReauthenticateWithPassword).toHaveBeenCalledWith('very secret', '')
		);
		expect(mockReauthenticateWithPassword.mock.invocationCallOrder[0]).toBeLessThan(
			mockRequestAccountDeletion.mock.invocationCallOrder[0]
		);
		expect(mockDeactivateAccountLocally).toHaveBeenCalledOnce();
	});

	it('asks for a code and does not send it again when the deletion fails', async () => {
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: false,
			password: true,
			google: false,
			github: false,
			passkey: false,
			two_factor: true,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		mockRequestAccountDeletion.mockRejectedValueOnce(
			new UserError('Bitte später erneut versuchen.')
		);
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.type(screen.getByLabelText('Passwort'), 'very secret');
		await user.type(screen.getByTestId('two-factor-code'), '123456');
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));
		expect(await screen.findByText('Bitte später erneut versuchen.')).toBeInTheDocument();
		expect(mockReauthenticateWithPassword).toHaveBeenCalledWith('very secret', '123456');
		expect(screen.queryByTestId('two-factor-code')).not.toBeInTheDocument();

		await user.click(screen.getByTestId('confirm-account-deletion'));
		await waitFor(() => expect(mockDeactivateAccountLocally).toHaveBeenCalledOnce());
		expect(mockReauthenticateWithPassword).toHaveBeenCalledOnce();
	});

	it('starts OAuth reauthentication with a linked provider', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockResolvedValue('#github-reauth');
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: false,
			password: false,
			google: false,
			github: true,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.click(screen.getByRole('button', { name: 'Mit GitHub bestätigen' }));

		expect(startOAuth).toHaveBeenCalledWith('github', 'reauth');
		await waitFor(() => expect(window.location.hash).toBe('#github-reauth'));
	});

	it('reports OAuth reauthentication startup failures and resets the button', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockRejectedValue('untyped OAuth failure');
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: false,
			password: false,
			google: true,
			github: false,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		const oauthButton = screen.getByRole('button', { name: 'Mit Google bestätigen' });
		await user.click(oauthButton);

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Die Anmeldung konnte nicht gestartet werden.'
		);
		expect(oauthButton).toBeEnabled();
	});

	it('confirms the deletion with a passkey', async () => {
		const options = {
			recent_authentication: false,
			password: false,
			google: false,
			github: false,
			passkey: true,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		};
		mockFetchDeletionOptions
			.mockResolvedValueOnce(options)
			.mockResolvedValue({ ...options, recent_authentication: true });
		passkeys.confirm
			.mockRejectedValueOnce(new PasskeyCancelled())
			.mockRejectedValueOnce(new PasskeyError('Falscher Passkey.'))
			.mockResolvedValue(undefined);
		render(ProfilePage);
		const user = userEvent.setup();
		await user.click(await screen.findByTestId('open-account-deletion'));
		const confirm = screen.getByTestId('deletion-confirm-passkey');
		await user.click(confirm);
		expect(await screen.findByRole('alert')).toHaveTextContent(/Bestätigung wurde abgebrochen/);
		await user.click(confirm);
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Falscher Passkey.'));
		await user.click(confirm);
		await waitFor(() =>
			expect(screen.queryByTestId('deletion-confirm-passkey')).not.toBeInTheDocument()
		);
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));
		await waitFor(() => expect(mockRequestAccountDeletion).toHaveBeenCalledWith('KONTO LÖSCHEN'));
		expect(mockReauthenticateWithPassword).not.toHaveBeenCalled();
	});

	it('returns to the security page and ignores unknown destinations', async () => {
		window.history.replaceState(null, '', '/profile?reauth=success');
		sessionStorage.setItem('lilly-reauth-return', 'account/security');
		const { unmount } = render(ProfilePage);
		await waitFor(() => expect(mockGoto).toHaveBeenCalledWith('/account/security'));
		unmount();
		mockGoto.mockClear();
		sessionStorage.setItem('lilly-reauth-return', '//evil.example');
		render(ProfilePage);
		await tick();
		expect(mockGoto).not.toHaveBeenCalled();
		expect(sessionStorage.getItem('lilly-reauth-return')).toBeNull();
	});

	it('names passkeys in the consent history', async () => {
		mockFetchPrivacyConsents.mockResolvedValue([
			{
				policy_version: 'v1',
				consented_at: '2026-12-26T10:00:00Z',
				registration_method: 'passkey'
			}
		]);
		render(ProfilePage);
		expect(await screen.findByTestId('privacy-consents-list')).toHaveTextContent('Passkey');
		expect(screen.getByTestId('account-security-link')).toHaveAttribute(
			'href',
			'/account/security'
		);
	});

	it('requires a linked provider when password reauthentication is unavailable', async () => {
		mockFetchDeletionOptions.mockResolvedValue({
			recent_authentication: false,
			password: false,
			google: false,
			github: false,
			confirmation_phrase: 'KONTO LÖSCHEN',
			grace_days: 7
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));

		expect(await screen.findByRole('alert')).toHaveTextContent(/verknüpften Anbieter/);
		expect(mockRequestAccountDeletion).not.toHaveBeenCalled();
		await fireEvent(document.querySelector('dialog')!, new Event('close'));
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('disables account deletion for an offline session', async () => {
		mockGetAuthState.mockReturnValue({ ...authedState(), isOfflineSession: true });
		render(ProfilePage);

		expect(await screen.findByTestId('open-account-deletion')).toBeDisabled();
		expect(screen.getByText('Diese Aktion ist offline nicht verfügbar.')).toBeInTheDocument();
	});

	it('uses the shared connectivity state to disable account deletion', async () => {
		mockOfflineStatus.online = false;
		render(ProfilePage);

		expect(await screen.findByTestId('open-account-deletion')).toBeDisabled();
		expect(screen.getByText('Diese Aktion ist offline nicht verfügbar.')).toBeInTheDocument();
	});

	it('shows deletion-option failures and retries loading them', async () => {
		mockFetchDeletionOptions
			.mockRejectedValueOnce(new UserError('Löschoptionen sind vorübergehend nicht verfügbar.'))
			.mockResolvedValueOnce({
				recent_authentication: true,
				password: true,
				google: false,
				github: false,
				confirmation_phrase: 'KONTO LÖSCHEN',
				grace_days: 7
			});
		render(ProfilePage);
		const user = userEvent.setup();

		expect(await screen.findByTestId('account-deletion-options-error')).toHaveTextContent(
			'Löschoptionen sind vorübergehend nicht verfügbar.'
		);
		expect(screen.getByTestId('open-account-deletion')).toBeDisabled();
		await user.click(screen.getByTestId('retry-account-deletion-options'));

		await waitFor(() => expect(screen.getByTestId('open-account-deletion')).toBeEnabled());
		expect(screen.queryByTestId('account-deletion-options-error')).not.toBeInTheDocument();
		expect(mockFetchDeletionOptions).toHaveBeenCalledTimes(2);
	});

	it('offers another attempt when the deletion options fail twice', async () => {
		mockFetchDeletionOptions
			.mockRejectedValueOnce(new UserError('Erster Versuch gescheitert.'))
			.mockRejectedValueOnce(new Error('English'));
		render(ProfilePage);

		const error = await screen.findByTestId('account-deletion-options-error');
		expect(error).toHaveTextContent('Erster Versuch gescheitert.');
		await userEvent.click(screen.getByTestId('retry-account-deletion-options'));

		await waitFor(() =>
			expect(screen.getByTestId('account-deletion-options-error')).toHaveTextContent(
				'Die Löschoptionen konnten nicht geladen werden.'
			)
		);
		expect(screen.getByTestId('retry-account-deletion-options')).toBeEnabled();
		expect(screen.getByTestId('open-account-deletion')).toBeDisabled();
	});

	it('retries local cleanup without scheduling deletion a second time', async () => {
		mockDeactivateAccountLocally
			.mockRejectedValueOnce(
				new UserError(
					'Lokale Kontodaten konnten nicht vollständig gelöscht werden. Bitte versuche es erneut.'
				)
			)
			.mockResolvedValueOnce(undefined);
		render(ProfilePage);
		const user = userEvent.setup();

		await user.click(await screen.findByTestId('open-account-deletion'));
		await user.type(screen.getByTestId('account-deletion-confirmation'), 'KONTO LÖSCHEN');
		await user.click(screen.getByTestId('confirm-account-deletion'));

		expect(await screen.findByRole('alert')).toHaveTextContent(/Lokale Kontodaten/);
		expect(screen.getByTestId('confirm-account-deletion')).toHaveTextContent(
			'Lokale Daten erneut löschen'
		);
		await user.click(screen.getByTestId('confirm-account-deletion'));

		await waitFor(() => expect(mockGoto).toHaveBeenCalledWith('/account/deletion'));
		expect(mockRequestAccountDeletion).toHaveBeenCalledOnce();
		expect(mockDeactivateAccountLocally).toHaveBeenCalledTimes(2);
	});

	it('edits and normalizes display name and optional location', async () => {
		mockUpdateProfile.mockResolvedValue({
			...profile,
			display_name: 'Neue Sammlerin',
			location: null
		});
		render(ProfilePage);
		const user = userEvent.setup();

		const name = await screen.findByTestId('profile-display-name-input');
		await user.clear(name);
		await user.type(name, '  Neue Sammlerin  ');
		const location = screen.getByTestId('profile-location-input');
		await user.clear(location);
		await user.type(location, '   ');
		await user.click(screen.getByTestId('save-profile'));

		await waitFor(() =>
			expect(mockUpdateProfile).toHaveBeenCalledWith({
				display_name: 'Neue Sammlerin',
				location: null
			})
		);
		expect(mockSetUser).toHaveBeenCalledWith(
			expect.objectContaining({ display_name: 'Neue Sammlerin' })
		);
		expect(screen.getByTestId('profile-message')).toHaveTextContent('Profildaten gespeichert.');
	});

	it('validates editable fields before sending them', async () => {
		render(ProfilePage);
		const user = userEvent.setup();
		const name = await screen.findByTestId('profile-display-name-input');
		await user.clear(name);
		await user.type(name, 'X');
		await user.click(screen.getByTestId('save-profile'));

		expect(
			await screen.findByText('Der Anzeigename muss 2 bis 100 Zeichen lang sein.')
		).toBeVisible();
		expect(name).toHaveAttribute('aria-invalid', 'true');
		expect(mockUpdateProfile).not.toHaveBeenCalled();
	});

	it('accepts astral characters up to the codepoint limits without native UTF-16 maxima', async () => {
		const displayName = '😀'.repeat(100);
		const locationValue = '📚'.repeat(255);
		mockUpdateProfile.mockResolvedValue({
			...profile,
			display_name: displayName,
			location: locationValue
		});
		render(ProfilePage);
		const user = userEvent.setup();
		const name = await screen.findByTestId('profile-display-name-input');
		const location = screen.getByTestId('profile-location-input');

		expect(name).not.toHaveAttribute('maxlength');
		expect(location).not.toHaveAttribute('maxlength');
		await fireEvent.input(name, { target: { value: displayName } });
		await fireEvent.input(location, { target: { value: locationValue } });
		await user.click(screen.getByTestId('save-profile'));

		await waitFor(() =>
			expect(mockUpdateProfile).toHaveBeenCalledWith({
				display_name: displayName,
				location: locationValue
			})
		);
		expect(screen.queryByText(/muss 2 bis 100 Zeichen/)).not.toBeInTheDocument();
	});

	it('clears a previous success message before client-side profile validation', async () => {
		render(ProfilePage);
		const user = userEvent.setup();
		const name = await screen.findByTestId('profile-display-name-input');

		await user.click(screen.getByTestId('save-profile'));
		expect(await screen.findByTestId('profile-message')).toHaveTextContent(
			'Profildaten gespeichert.'
		);
		await user.clear(name);
		await user.type(name, 'X');
		await user.click(screen.getByTestId('save-profile'));

		expect(await screen.findByText(/muss 2 bis 100 Zeichen/)).toBeVisible();
		expect(screen.queryByTestId('profile-message')).not.toBeInTheDocument();
		expect(mockUpdateProfile).toHaveBeenCalledOnce();
	});

	it('validates the Unicode length of the optional location', async () => {
		render(ProfilePage);
		const user = userEvent.setup();
		const location = await screen.findByTestId('profile-location-input');
		await fireEvent.input(location, { target: { value: '📚'.repeat(256) } });
		await user.click(screen.getByTestId('save-profile'));

		expect(
			await screen.findByText('Der Standort darf höchstens 255 Zeichen lang sein.')
		).toBeVisible();
		expect(location).toHaveAttribute('aria-invalid', 'true');
		expect(location).toHaveAttribute('aria-describedby', 'location-hint location-error');
		expect(mockUpdateProfile).not.toHaveBeenCalled();
	});

	it('maps backend field validation errors back to the corresponding input', async () => {
		mockUpdateProfile.mockRejectedValue(
			new ApiError(400, { code: 'validation_failed', fields: { location: 'Invalid location' } })
		);
		render(ProfilePage);
		const user = userEvent.setup();

		await screen.findByTestId('profile-location-input');
		await user.click(screen.getByTestId('save-profile'));

		expect(await screen.findByText('Bitte prüfe diese Angabe.')).toBeVisible();
		expect(screen.getByTestId('profile-location-input')).toHaveAttribute('aria-invalid', 'true');
		expect(screen.getByRole('alert')).toHaveTextContent(
			'Die Profildaten konnten nicht gespeichert werden. Bitte prüfe deine Eingaben.'
		);
	});

	it('uploads and removes an avatar with accessible controls', async () => {
		render(ProfilePage);
		const user = userEvent.setup();
		const input = await screen.findByTestId('profile-avatar-input');
		const avatar = new File(['avatar'], 'avatar.png', { type: 'image/png' });

		await user.upload(input, avatar);
		await waitFor(() => expect(mockUploadAvatar).toHaveBeenCalledWith(avatar));
		expect(await screen.findByAltText('Avatar von Sammler')).toHaveAttribute(
			'src',
			expect.stringContaining('/api/v1/users/7/avatar?v=')
		);
		await user.click(screen.getByTestId('delete-avatar'));
		await waitFor(() => expect(mockDeleteAvatar).toHaveBeenCalledOnce());
		expect(screen.queryByTestId('delete-avatar')).not.toBeInTheDocument();
		expect(screen.getByTestId('avatar-message')).toHaveTextContent('Avatar entfernt.');
	});

	it('reports at the avatar when it can neither be stored nor removed', async () => {
		mockFetchOwnProfile.mockResolvedValue({
			...profile,
			avatar_url: '/api/v1/users/7/avatar'
		});
		mockUploadAvatar.mockRejectedValueOnce(new Error('disk full'));
		mockDeleteAvatar.mockRejectedValueOnce(new Error('disk full'));
		render(ProfilePage);
		const user = userEvent.setup();

		await user.upload(
			await screen.findByTestId('profile-avatar-input'),
			new File(['avatar'], 'avatar.png', { type: 'image/png' })
		);
		const message = await screen.findByRole('alert');
		expect(message).toHaveTextContent('Der Avatar konnte nicht gespeichert werden.');
		expect(screen.getByTestId('avatar-message')).toContainElement(message);
		expect(screen.getByTestId('profile-avatar-input')).toBeEnabled();

		await user.click(screen.getByTestId('delete-avatar'));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Avatar konnte nicht entfernt werden.'
			)
		);
		expect(screen.getByAltText('Avatar von Sammler')).toBeInTheDocument();
		expect(screen.getByTestId('delete-avatar')).toBeEnabled();
		expect(screen.queryByText(/disk full/)).not.toBeInTheDocument();
	});

	it.each([
		['profile-avatar-input', null],
		['profile-avatar-camera-input', 'user']
	])('shrinks a large photo from %s', async (testId, capture) => {
		const { decode, bitmap } = stubImageDecoder(4080, 3072);
		const decoding = Promise.withResolvers<typeof bitmap>();
		decode.mockReturnValueOnce(decoding.promise);
		render(ProfilePage);
		const input = await screen.findByTestId(testId);
		expect(input.getAttribute('capture')).toBe(capture);

		await userEvent.upload(input, photoFile('IMG_1.jpg', 'image/jpeg', 7));
		expect(screen.getByText('IMG_1.jpg wird vorbereitet …')).toBeInTheDocument();
		expect(screen.getByTestId('profile-avatar-input')).toBeDisabled();
		expect(screen.getByTestId('profile-avatar-camera-input')).toBeDisabled();

		decoding.resolve(bitmap);
		expect(await screen.findByTestId('avatar-message')).toHaveTextContent('Avatar gespeichert.');
		const [uploaded] = mockUploadAvatar.mock.lastCall!;
		expect(uploaded.size).toBeLessThan(5 * 1024 * 1024);
	});

	it('offers the camera for the avatar on touch devices', async () => {
		render(ProfilePage);
		const camera = await screen.findByLabelText('Foto aufnehmen');
		expect(camera).toBe(screen.getByTestId('profile-avatar-camera-input'));
		expect(camera.closest('.hidden')).toHaveClass('pointer-coarse:contents');
	});

	it('rejects unsupported or oversized avatars before upload', async () => {
		render(ProfilePage);
		const user = userEvent.setup({ applyAccept: false });
		const input = await screen.findByTestId('profile-avatar-input');

		await user.upload(input, new File(['text'], 'avatar.txt', { type: 'text/plain' }));
		expect(await screen.findByTestId('avatar-message')).toHaveTextContent('JPEG-, PNG- oder WebP');
		expect(mockUploadAvatar).not.toHaveBeenCalled();

		await user.upload(
			input,
			new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
		);
		await waitFor(() =>
			expect(screen.getByTestId('avatar-message')).toHaveTextContent('höchstens')
		);
		expect(mockUploadAvatar).not.toHaveBeenCalled();
	});

	it('clears a previous avatar success before rejecting a new file locally', async () => {
		render(ProfilePage);
		const user = userEvent.setup({ applyAccept: false });
		const input = await screen.findByTestId('profile-avatar-input');

		await user.upload(input, new File(['avatar'], 'avatar.png', { type: 'image/png' }));
		expect(await screen.findByTestId('avatar-message')).toHaveTextContent('Avatar gespeichert.');
		await user.upload(input, new File(['text'], 'avatar.txt', { type: 'text/plain' }));

		expect(await screen.findByTestId('avatar-message')).toHaveTextContent('JPEG-, PNG- oder WebP');
		expect(screen.queryByText('Avatar gespeichert.')).not.toBeInTheDocument();
		expect(mockUploadAvatar).toHaveBeenCalledOnce();
	});

	it('loads private account data and initializes both visibility toggles', async () => {
		render(ProfilePage);

		await waitFor(() =>
			expect(screen.getByTestId('profile-display-name')).toHaveTextContent('Sammler')
		);
		expect(screen.getByTestId('profile-email')).toHaveTextContent('sammler@example.com');
		expect(screen.getByTestId('profile-public-toggle')).not.toBeChecked();
		expect(screen.getByTestId('collection-public-toggle')).not.toBeChecked();
		expect(mockFetchOwnProfile).toHaveBeenCalledOnce();
		expect(screen.getByTestId('privacy-consents-list')).toHaveTextContent(
			'Version test-v1 1.1.2026, 01:00:00'
		);
	});

	it('labels every supported registration method in consent history', async () => {
		mockFetchPrivacyConsents.mockResolvedValue([
			{
				policy_version: 'google-v1',
				consented_at: '2026-01-01T00:00:00',
				registration_method: 'google'
			},
			{
				policy_version: 'github-v1',
				consented_at: '2026-01-02T00:00:00',
				registration_method: 'github'
			},
			{
				policy_version: 'legacy-v1',
				consented_at: '2026-01-03T00:00:00',
				registration_method: 'legacy'
			}
		]);

		render(ProfilePage);

		const history = await screen.findByTestId('privacy-consents-list');
		expect(history).toHaveTextContent('Google');
		expect(history).toHaveTextContent('GitHub');
		expect(history).toHaveTextContent('Bestehendes Konto');
	});

	it('shows an explicit empty state when no versioned consent exists', async () => {
		mockFetchPrivacyConsents.mockResolvedValue([]);

		render(ProfilePage);

		expect(await screen.findByTestId('privacy-consents-empty')).toHaveTextContent(
			'noch kein versionierter Eintrag'
		);
	});

	it('keeps profile controls available when only consent history fails', async () => {
		mockFetchPrivacyConsents.mockRejectedValue(new UserError('Consent-Historie nicht verfügbar'));

		render(ProfilePage);

		expect(await screen.findByTestId('profile-display-name')).toHaveTextContent('Sammler');
		expect(screen.getByTestId('save-visibility')).toBeEnabled();
		expect(screen.getByTestId('privacy-consents-error')).toHaveTextContent(
			'Consent-Historie nicht verfügbar'
		);
	});

	it('uses a scoped fallback for an untyped consent-history failure', async () => {
		mockFetchPrivacyConsents.mockRejectedValue('untyped consent failure');

		render(ProfilePage);

		expect(await screen.findByTestId('profile-display-name')).toBeInTheDocument();
		expect(screen.getByTestId('privacy-consents-error')).toHaveTextContent(
			'Die Datenschutz-Einwilligungen konnten nicht geladen werden.'
		);
	});

	it('shows the explicit warning that public collections include personal notes', async () => {
		render(ProfilePage);

		await waitFor(() => expect(screen.getByTestId('collection-public-toggle')).toBeInTheDocument());
		expect(
			screen.getByText('Öffentliche Sammlungen zeigen auch deine persönlichen Heftnotizen.')
		).toBeInTheDocument();
		expect(screen.getByTestId('collection-public-toggle')).toHaveAttribute(
			'aria-describedby',
			'collection-public-warning'
		);
	});

	it('saves every combination without coupling profile and collection visibility', async () => {
		mockUpdateVisibility.mockResolvedValue({
			profile_public: false,
			collection_public: true
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('collection-public-toggle')).toBeInTheDocument());
		await user.click(screen.getByTestId('collection-public-toggle'));
		await user.click(screen.getByTestId('save-visibility'));

		await waitFor(() =>
			expect(mockUpdateVisibility).toHaveBeenCalledWith({
				profile_public: false,
				collection_public: true
			})
		);
		expect(screen.getByTestId('visibility-message')).toHaveTextContent('Sichtbarkeit gespeichert.');
		expect(screen.getByRole('link', { name: 'Öffentliche Sammlung ansehen' })).toHaveAttribute(
			'href',
			'/users/7/collection'
		);
	});

	it('sends a profile-only public configuration independently', async () => {
		mockUpdateVisibility.mockResolvedValue({
			profile_public: true,
			collection_public: false
		});
		render(ProfilePage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('profile-public-toggle')).toBeInTheDocument());
		await user.click(screen.getByTestId('profile-public-toggle'));
		await user.click(screen.getByTestId('save-visibility'));

		await waitFor(() =>
			expect(mockUpdateVisibility).toHaveBeenCalledWith({
				profile_public: true,
				collection_public: false
			})
		);
		expect(
			screen.queryByRole('link', { name: 'Öffentliche Sammlung ansehen' })
		).not.toBeInTheDocument();
	});

	it('reports load and update failures accessibly', async () => {
		mockFetchOwnProfile.mockRejectedValueOnce(new UserError('Profilfehler'));
		const failedLoad = render(ProfilePage);
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Profilfehler'));
		failedLoad.unmount();

		mockFetchOwnProfile.mockResolvedValueOnce({ ...profile });
		mockUpdateVisibility.mockRejectedValueOnce(new UserError('Speicherfehler'));
		render(ProfilePage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('save-visibility')).toBeInTheDocument());
		await user.click(screen.getByTestId('save-visibility'));
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Speicherfehler'));
	});

	it('uses fallback messages for untyped load and update failures', async () => {
		mockFetchOwnProfile.mockRejectedValueOnce('untyped load failure');
		const failedLoad = render(ProfilePage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Das Profil konnte nicht geladen werden.')
		);
		failedLoad.unmount();

		mockFetchOwnProfile.mockResolvedValueOnce({ ...profile });
		mockUpdateVisibility.mockRejectedValueOnce('untyped update failure');
		render(ProfilePage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('save-visibility')).toBeInTheDocument());
		await user.click(screen.getByTestId('save-visibility'));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Sichtbarkeit konnte nicht gespeichert werden.'
			)
		);
	});

	it('links to lists and visibility alongside the saved profile and reading totals', async () => {
		render(ProfilePage);
		expect(await screen.findByText(/Hefte im Regal/)).toHaveTextContent(
			'3 Hefte im Regal · 6 gelesen'
		);
		expect(screen.getByRole('link', { name: /Wunschliste\s2/ })).toHaveAttribute(
			'href',
			'/trades/wanted'
		);
		expect(screen.getByRole('link', { name: 'Tauschliste' })).toHaveAttribute(
			'href',
			'/trades/offers'
		);
		expect(screen.getByRole('link', { name: /Profil und Sammlung freigeben/ })).toHaveAttribute(
			'href',
			'/profile#visibility-heading'
		);
	});
	it('keeps privacy controls available without optional statistics', async () => {
		fetchStats.mockRejectedValueOnce(new Error('offline'));
		fetchProgress.mockRejectedValueOnce(new Error('offline'));
		render(ProfilePage);
		expect(await screen.findByTestId('save-visibility')).toBeEnabled();
		expect(screen.getByRole('link', { name: 'Wunschliste' })).toBeInTheDocument();
		expect(screen.queryByText(/Hefte im Regal/)).toBeNull();
	});
	it('keeps each message at its own button', async () => {
		mockUpdateVisibility.mockRejectedValueOnce(new UserError('Speicherfehler'));
		render(ProfilePage);
		const user = userEvent.setup();
		await user.click(await screen.findByTestId('save-profile'));
		const saved = await screen.findByTestId('profile-message');
		expect(screen.getByTestId('save-profile').closest('form')).toContainElement(saved);

		await user.click(screen.getByTestId('save-visibility'));
		const failed = await screen.findByTestId('visibility-message');
		expect(failed).toHaveTextContent('Speicherfehler');
		expect(screen.getByRole('region', { name: 'Sichtbarkeit' })).toContainElement(failed);
		// The other action has its own message.
		expect(saved).toBeInTheDocument();

		await user.upload(
			screen.getByTestId('profile-avatar-input'),
			new File(['avatar'], 'avatar.png', { type: 'image/png' })
		);
		const avatar = await screen.findByTestId('avatar-message');
		expect(screen.getByTestId('profile-avatar-input').closest('fieldset')).toContainElement(avatar);
		expect(failed).toBeInTheDocument();
		expect(screen.queryByTestId('profile-error')).not.toBeInTheDocument();
	});

	it('offers the settings of the device between the visibility and the deletion', async () => {
		render(ProfilePage);
		const device = await screen.findByTestId('device-settings');
		const headings = screen
			.getAllByRole('heading', { level: 2 })
			.map((heading) => heading.textContent?.trim());
		expect(headings.slice(headings.indexOf('Sichtbarkeit'))).toEqual([
			'Sichtbarkeit',
			'Auf diesem Gerät',
			'Konto löschen'
		]);
		expect(device).toHaveTextContent('Auf diesem Gerät');
	});

	it('shows only the failure and the device when the profile cannot be loaded', async () => {
		mockFetchOwnProfile.mockRejectedValueOnce(new UserError('Profilfehler'));
		render(ProfilePage);
		expect(await screen.findByTestId('profile-error')).toHaveTextContent('Profilfehler');
		expect(screen.queryByTestId('save-profile')).not.toBeInTheDocument();
		// Offline the profile is missing as well, but the last comparison is still known.
		expect(screen.getByTestId('device-settings')).toBeInTheDocument();
	});

	it('redirects unauthenticated users to login without requesting profile data', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });

		render(ProfilePage);

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mockFetchOwnProfile).not.toHaveBeenCalled();
	});

	it('waits for authentication to finish before loading or redirecting', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });

		render(ProfilePage);

		expect(goto).not.toHaveBeenCalled();
		expect(mockFetchOwnProfile).not.toHaveBeenCalled();
		expect(screen.getByTestId('profile-loading')).toBeInTheDocument();
	});
});
