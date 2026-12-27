import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { SvelteMap } from 'svelte/reactivity';
import { tick } from 'svelte';
import FeedbackDialog from '#lib/components/feedback/FeedbackDialog.svelte';
import { FeedbackError } from '#lib/api/feedback.js';
import { releases } from '#lib/changelog.js';

const mocks = vi.hoisted(() => ({
	auth: { isAuthenticated: false, user: null as { id: number; email: string } | null },
	offline: { online: true },
	page: {
		url: new URL('http://localhost/shared/geheim?token=abc'),
		route: { id: '/shared/[token]' as string | null }
	},
	send: vi.fn(),
	isDirty: undefined as (() => boolean) | undefined,
	untrack: vi.fn()
}));
vi.mock('$app/paths', () => ({ resolve: (path: string) => `/${path}` }));
vi.mock('$app/state', () => ({ page: mocks.page }));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mocks.auth }));
vi.mock('#lib/offline/status.svelte.js', () => ({ getOfflineStatus: () => mocks.offline }));
vi.mock('#lib/offline/pwa.svelte.js', () => ({
	trackUnsavedChanges: (_: HTMLElement, isDirty: () => boolean) => {
		mocks.isDirty = isDirty;
		return { destroy: mocks.untrack };
	}
}));
vi.mock('#lib/api/feedback.js', async (original) => ({
	...(await original<typeof import('#lib/api/feedback.js')>()),
	sendFeedback: mocks.send
}));

const dialog = () => screen.getByTestId<HTMLDialogElement>('feedback-dialog');
const expectClosed = () => expect(screen.queryByTestId('feedback-dialog')).not.toBeInTheDocument();
const message = () => screen.getByTestId<HTMLTextAreaElement>('feedback-message');
async function open() {
	render(FeedbackDialog);
	await userEvent.click(screen.getByTestId('feedback-trigger'));
}
const submit = () => userEvent.click(screen.getByTestId('feedback-submit'));

beforeEach(() => {
	vi.clearAllMocks();
	mocks.send.mockReset().mockResolvedValue(undefined);
	Object.assign(mocks.auth, { isAuthenticated: false, user: null });
	mocks.offline.online = true;
	mocks.page.route.id = '/shared/[token]';
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		this.dispatchEvent(new Event('close'));
	};
});

describe('feedback dialog', () => {
	it('is a quiet labelled button that opens only on request', async () => {
		render(FeedbackDialog);
		const trigger = screen.getByRole('button', { name: 'Feedback' });
		expect(trigger).toHaveTextContent('Feedback');
		expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
		expect(trigger.className).not.toMatch(/animate|transition/);
		// Pages must not contain a hidden second e-mail field.
		expectClosed();
		await userEvent.click(trigger);
		expect(dialog().open).toBe(true);
		expect(message()).toHaveFocus();
		expect(dialog()).toHaveAccessibleName('Feedback zu LILLY');
		expect(dialog()).toHaveAccessibleDescription(/Schreib es den Menschen/);
	});

	it('keeps a draft while the account loads and drops it when the account changes', async () => {
		const session = new SvelteMap<'user', { id: number; email: string }>();
		Object.defineProperty(mocks.auth, 'user', {
			configurable: true,
			get: () => session.get('user') ?? null
		});
		try {
			await open();
			await userEvent.type(message(), 'Entwurf');
			session.set('user', { id: 1, email: 'eins@example.test' });
			await tick();
			expect(message()).toHaveValue('Entwurf');
			session.set('user', { id: 2, email: 'zwei@example.test' });
			await tick();
			expectClosed();
			expect(mocks.isDirty?.()).toBe(false);
			await userEvent.click(screen.getByTestId('feedback-trigger'));
			await userEvent.type(message(), 'Von Konto zwei');
			session.delete('user');
			await tick();
			expectClosed();
			expect(mocks.isDirty?.()).toBe(false);
		} finally {
			Object.defineProperty(mocks.auth, 'user', {
				configurable: true,
				writable: true,
				value: null
			});
		}
	});

	it('sends the route pattern and version, never the address of the page', async () => {
		await open();
		await userEvent.type(message(), 'Der Link klemmt');
		await userEvent.selectOptions(screen.getByTestId('feedback-category'), 'Fehler');
		await userEvent.type(screen.getByTestId('feedback-email'), ' gast@example.test ');
		await submit();
		expect(await screen.findByTestId('feedback-success')).toHaveTextContent('Danke!');
		expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
			submission_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			message: 'Der Link klemmt',
			category: 'bug',
			route: '/shared/[token]',
			app_version: releases[0].version,
			contact_email: 'gast@example.test',
			reply_to_account: false,
			website: ''
		});
		expect(JSON.stringify(mocks.send.mock.calls)).not.toContain('geheim');
		expect(screen.getByTestId('feedback-close')).toHaveFocus();
		await userEvent.click(screen.getByTestId('feedback-close'));
		expectClosed();
		expect(screen.getByTestId('feedback-trigger')).toHaveFocus();
		await userEvent.click(screen.getByTestId('feedback-trigger'));
		expect(message()).toHaveValue('');
	});

	it('lets members decide whether their address is sent', async () => {
		Object.assign(mocks.auth, {
			isAuthenticated: true,
			user: { id: 1, email: 'sammler@example.test' }
		});
		mocks.page.route.id = null;
		await open();
		expect(screen.queryByTestId('feedback-email')).not.toBeInTheDocument();
		const reply = screen.getByRole('checkbox', { name: /sammler@example\.test mitgeschickt/ });
		expect(reply).not.toBeChecked();
		await userEvent.type(message(), 'Bitte antworten');
		await userEvent.click(reply);
		await submit();
		expect(mocks.send).toHaveBeenCalledWith(
			expect.objectContaining({
				route: null,
				category: null,
				contact_email: null,
				reply_to_account: true
			})
		);
	});

	it('explains missing and invalid entries next to the field', async () => {
		await open();
		await userEvent.type(message(), '   ');
		await submit();
		expect(message()).toHaveAccessibleDescription(/Bitte schreib uns/);
		expect(message()).toHaveAttribute('aria-invalid', 'true');
		expect(message()).toHaveFocus();
		await userEvent.type(message(), 'Text');
		const email = screen.getByTestId('feedback-email');
		await userEvent.type(email, 'keine-adresse');
		await submit();
		expect(email).toHaveAccessibleDescription('Bitte gib eine gültige E-Mail-Adresse ein.');
		expect(email).toHaveFocus();
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it('shows the progress and prevents a second click', async () => {
		let finish = () => {};
		mocks.send.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
		await open();
		await userEvent.type(message(), 'Text');
		await submit();
		expect(screen.getByTestId('feedback-submit')).toBeDisabled();
		expect(screen.getByTestId('feedback-submit')).toHaveTextContent('Wird gesendet …');
		finish();
		expect(await screen.findByTestId('feedback-success')).toBeInTheDocument();
		expect(mocks.send).toHaveBeenCalledOnce();
	});

	it('keeps the text after a failure and repeats it under the same key', async () => {
		mocks.send
			.mockRejectedValueOnce(new FeedbackError('Bitte später erneut.', 503))
			.mockRejectedValueOnce(new Error('unexpected'))
			.mockRejectedValueOnce(new FeedbackError('Prüfe die Eingaben.', 400, { message: 'x' }));
		await open();
		await userEvent.type(message(), 'Wichtig');
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent('Bitte später erneut.');
		expect(dialog().open).toBe(true);
		expect(message()).toHaveValue('Wichtig');
		await submit();
		expect(screen.getByRole('alert')).toHaveTextContent('Dein Feedback konnte nicht gesendet');
		await userEvent.type(message(), ' und neu');
		await submit();
		expect(screen.getByTestId('feedback-message-error')).toHaveTextContent('höchstens 4000');
		await submit();
		await screen.findByTestId('feedback-success');
		const keys = mocks.send.mock.calls.map(([feedback]) => feedback.submission_id);
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).not.toBe(keys[0]);
		expect(keys[3]).toBe(keys[2]);
	});

	it('keeps an unsent text when it is closed and protects it from reloads', async () => {
		await open();
		expect(mocks.isDirty?.()).toBe(false);
		await userEvent.type(message(), 'Entwurf');
		expect(mocks.isDirty?.()).toBe(true);
		await submitEmptyEmailError();
		await userEvent.click(screen.getByTestId('feedback-cancel'));
		expectClosed();
		expect(mocks.isDirty?.()).toBe(true);
		expect(mocks.untrack).not.toHaveBeenCalled();
		expect(screen.getByTestId('feedback-trigger')).toHaveFocus();
		await userEvent.click(screen.getByTestId('feedback-trigger'));
		expect(message()).toHaveValue('Entwurf');
		expect(screen.queryByTestId('feedback-email-error')).not.toBeInTheDocument();
	});

	async function submitEmptyEmailError() {
		await userEvent.type(screen.getByTestId('feedback-email'), 'x');
		await submit();
		expect(screen.getByTestId('feedback-email-error')).toBeInTheDocument();
	}

	it('waits for a connection', async () => {
		mocks.offline.online = false;
		await open();
		expect(screen.getByTestId('feedback-offline')).toHaveTextContent('Du bist offline.');
		expect(screen.getByTestId('feedback-submit')).toBeDisabled();
	});

	it('explains what is sent, links to the privacy page and hides the trap', async () => {
		await open();
		await waitFor(() => expect(message()).toHaveFocus());
		const link = screen.getByTestId('feedback-privacy');
		expect(link).toHaveAttribute('href', '/privacy');
		expect(link).toHaveAttribute('target', '_blank');
		expect(dialog()).toHaveTextContent('der Zeitpunkt, der Bereich der App, die Version');
		expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument();
	});
});
