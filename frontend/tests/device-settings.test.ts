import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';

const mocks = vi.hoisted(() => ({ synchronizeDevice: vi.fn(), promptInstall: vi.fn() }));

vi.mock('#lib/offline/status.svelte.js', () => ({
	getOfflineStatus: () => status,
	synchronizeDevice: mocks.synchronizeDevice
}));
vi.mock('#lib/offline/pwa.svelte.js', () => ({
	getPwaState: () => pwa,
	promptInstall: mocks.promptInstall
}));

import DeviceSettings from '#lib/components/offline/DeviceSettings.svelte';
import { pwa, resetSyncStatus, status } from './fixtures/sync-status.svelte';

const button = () => screen.getByTestId('synchronize-button');

describe('DeviceSettings', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		resetSyncStatus();
	});

	it('explains what the device stores and when it was compared last', () => {
		status.lastSyncedAt = '2026-12-30T13:05:09Z';
		render(DeviceSettings);
		expect(screen.getByRole('region', { name: 'Auf diesem Gerät' })).toHaveTextContent(
			'LILLY speichert deine Sammlung auf diesem Gerät, damit du sie auch ohne Internetverbindung nutzen kannst.'
		);
		// The tests run in Berlin.
		expect(screen.getByTestId('last-synced')).toHaveTextContent(
			'Letzter Abgleich: 30.12.2026, 14:05'
		);
		expect(screen.getByText('30.12.2026, 14:05')).toHaveAttribute(
			'datetime',
			'2026-12-30T13:05:09Z'
		);
	});

	it('tells that nothing was compared yet', () => {
		render(DeviceSettings);
		expect(screen.getByTestId('last-synced')).toHaveTextContent('Noch nicht abgeglichen');
	});

	it('synchronizes on request and confirms it', async () => {
		const finished = Promise.withResolvers<void>();
		mocks.synchronizeDevice.mockReturnValue(finished.promise);
		render(DeviceSettings);
		expect(button()).toHaveAccessibleName('Jetzt synchronisieren');
		await userEvent.click(button());
		expect(button()).toHaveAccessibleName('Wird synchronisiert …');
		expect(button()).toBeDisabled();

		finished.resolve();
		expect(await screen.findByTestId('synchronize-message')).toHaveTextContent(
			'Deine Sammlung ist auf dem neuesten Stand.'
		);
		expect(button()).toBeEnabled();
	});

	it('leaves conflicts to the line below the header', async () => {
		mocks.synchronizeDevice.mockImplementation(async () => {
			status.conflictCount = 1;
		});
		render(DeviceSettings);
		await userEvent.click(button());
		await vi.waitFor(() => expect(button()).toBeEnabled());
		expect(screen.queryByTestId('synchronize-message')).not.toBeInTheDocument();
	});

	it('does not claim success while changes are still waiting, for example in another tab', async () => {
		mocks.synchronizeDevice.mockImplementation(async () => {
			status.pendingCount = 1;
		});
		render(DeviceSettings);
		await userEvent.click(button());
		expect(await screen.findByTestId('synchronize-message')).toHaveTextContent(
			'Deine Änderungen werden noch übertragen. Versuche es gleich noch einmal.'
		);
	});

	it('reports a failure and forgets it with the next attempt', async () => {
		mocks.synchronizeDevice.mockRejectedValueOnce(new UserError('LILLY ist überlastet.'));
		render(DeviceSettings);
		await userEvent.click(button());
		const message = await screen.findByTestId('synchronize-message');
		expect(message).toHaveTextContent('LILLY ist überlastet.');
		expect(message).toHaveRole('alert');

		mocks.synchronizeDevice.mockRejectedValueOnce(new Error('internal details'));
		await userEvent.click(button());
		expect(await screen.findByTestId('synchronize-message')).toHaveTextContent(
			'Die Sammlung konnte nicht synchronisiert werden.'
		);
	});

	it('needs a connection', () => {
		status.online = false;
		render(DeviceSettings);
		expect(button()).toBeDisabled();
		expect(button()).toHaveAccessibleDescription('Dafür brauchst du eine Internetverbindung.');
	});

	it('offers the installation only when the browser allows it', async () => {
		const { unmount } = render(DeviceSettings);
		expect(screen.queryByTestId('profile-install-button')).not.toBeInTheDocument();
		unmount();

		pwa.canInstall = true;
		render(DeviceSettings);
		const install = screen.getByRole('button', { name: 'LILLY installieren' });
		expect(install).toBe(screen.getByTestId('profile-install-button'));
		await userEvent.click(install);
		expect(mocks.promptInstall).toHaveBeenCalledOnce();
	});
});
