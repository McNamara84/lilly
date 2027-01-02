<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		FeedbackError,
		MAX_FEEDBACK_CHARS,
		sendFeedback,
		type Feedback,
		type FeedbackCategory
	} from '#lib/api/feedback.js';
	import { releases } from '#lib/changelog.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { trackUnsavedChanges } from '#lib/offline/pwa.svelte.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';

	const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
		{ value: 'bug', label: 'Fehler' },
		{ value: 'idea', label: 'Idee' },
		{ value: 'usability', label: 'Bedienbarkeit' },
		{ value: 'other', label: 'Sonstiges' }
	];

	const auth = getAuthState();
	const offline = getOfflineStatus();

	let { inline = false }: { inline?: boolean } = $props();
	let trigger: HTMLButtonElement;
	let returnFocus: HTMLButtonElement;
	let dialog = $state<HTMLDialogElement>();
	let messageInput = $state<HTMLTextAreaElement>();
	let emailInput = $state<HTMLInputElement>();
	let closeButton = $state<HTMLButtonElement>();

	let message = $state('');
	let category = $state<FeedbackCategory | ''>('');
	let contactEmail = $state('');
	let replyToAccount = $state(false);
	let website = $state('');
	let messageError = $state('');
	let emailError = $state('');
	let error = $state('');
	/** A closed dialog leaves no second set of fields that forms or password managers could find. */
	let opened = $state(false);
	let sending = $state(false);
	let sent = $state(false);
	let attempt: { content: string; key: string } | undefined;
	let account = auth.user?.id;

	// A draft never passes from one account to the next, but it outlasts the start of the app, which
	// loads the account after the page.
	$effect(() => {
		const current = auth.user?.id;
		if (account !== undefined && current !== account) {
			untrack(() => {
				reset();
				dialog?.close();
			});
		}
		account = current;
	});

	export async function open(opener = trigger) {
		returnFocus = opener;
		sent = false;
		opened = true;
		await tick();
		dialog?.showModal();
		messageInput?.focus();
	}

	function reset() {
		message = category = contactEmail = website = '';
		replyToAccount = false;
		attempt = undefined;
	}

	/** The text stays for the next time, unless it was sent. */
	function closed() {
		opened = false;
		messageError = emailError = error = '';
		returnFocus.focus();
	}

	function validate(): boolean {
		messageError = message.trim() ? '' : 'Bitte schreib uns, worum es geht.';
		emailError =
			emailInput && !emailInput.validity.valid ? 'Bitte gib eine gültige E-Mail-Adresse ein.' : '';
		if (messageError) messageInput?.focus();
		else if (emailError) emailInput?.focus();
		return !messageError && !emailError;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		error = '';
		if (sending || !validate()) return;
		const content: Omit<Feedback, 'submission_id'> = {
			message,
			category: category || null,
			route: page.route.id,
			app_version: releases[0]?.version ?? null,
			contact_email: auth.isAuthenticated ? null : contactEmail.trim() || null,
			reply_to_account: auth.isAuthenticated && replyToAccount,
			website
		};
		// A changed text is a new message. Only an identical one repeats the last attempt.
		const fingerprint = JSON.stringify(content);
		if (attempt?.content !== fingerprint)
			attempt = { content: fingerprint, key: crypto.randomUUID() };
		sending = true;
		try {
			await sendFeedback({ submission_id: attempt.key, ...content });
			reset();
			sent = true;
		} catch (cause) {
			const fields = cause instanceof FeedbackError ? cause.fields : undefined;
			if (fields?.message)
				messageError = `Der Text darf höchstens ${MAX_FEEDBACK_CHARS} Zeichen haben.`;
			if (fields?.contact_email) emailError = 'Bitte gib eine gültige E-Mail-Adresse ein.';
			error = errorMessage(cause, 'Dein Feedback konnte nicht gesendet werden.');
		} finally {
			sending = false;
		}
		if (!sent) return;
		await tick();
		closeButton?.focus();
	}

	/** A waiting PWA update must not reload the page while somebody writes. */
	function protectDraft(element: HTMLElement) {
		const tracker = trackUnsavedChanges(element, () => message.trim() !== '');
		return () => tracker.destroy();
	}
</script>

<!-- Below `xl` the action sits under the wordmark, where it covers nothing. From `xl` on every page
leaves a free margin for the tab at the edge. -->
<button
	bind:this={trigger}
	type="button"
	class={inline
		? 'min-h-11 hover:underline'
		: 'flex h-6 cursor-pointer items-center gap-1 rounded text-xs text-(--text-secondary) hover:text-(--text-primary) xl:fixed xl:top-1/2 xl:right-0 xl:h-auto xl:w-6 xl:-translate-y-1/2 xl:justify-center xl:rounded-r-none xl:border xl:border-r-0 xl:border-(--glass-border) xl:bg-(--surface-raised) xl:py-3 xl:[writing-mode:vertical-rl]'}
	aria-haspopup="dialog"
	onclick={() => open()}
	data-testid="feedback-trigger"
	{@attach protectDraft}
>
	{#if !inline}<svg
			width="12"
			height="12"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
		</svg>{/if}
	Feedback
</button>

{#if opened}
	<dialog
		bind:this={dialog}
		class="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),32rem)] overflow-y-auto rounded-xl border border-(--glass-border) p-5 text-left text-(--text-primary) backdrop:bg-black/60 sm:p-6"
		style="background-color: var(--surface-raised);"
		aria-labelledby="feedback-heading"
		aria-describedby={sent ? undefined : 'feedback-purpose'}
		onclose={closed}
		data-testid="feedback-dialog"
	>
		<h2 id="feedback-heading" class="text-xl font-bold">Feedback zu LILLY</h2>
		{#if sent}
			<p class="mt-3" role="status" data-testid="feedback-success">
				Danke! Deine Nachricht ist angekommen und geht an die Menschen, die LILLY betreuen.
			</p>
			<div class="mt-5 flex justify-end">
				<button
					bind:this={closeButton}
					type="button"
					class="btn variant-filled"
					onclick={() => dialog?.close()}
					data-testid="feedback-close"
				>
					Schließen
				</button>
			</div>
		{:else}
			<p id="feedback-purpose" class="mt-2 text-sm text-(--text-secondary)">
				Etwas klemmt, fehlt oder gefällt dir? Schreib es den Menschen, die LILLY betreuen.
			</p>
			<form class="mt-4 space-y-4" onsubmit={submit} novalidate>
				<div>
					<label for="feedback-message" class="mb-1 block text-sm font-medium">
						Deine Nachricht
					</label>
					<textarea
						id="feedback-message"
						bind:this={messageInput}
						bind:value={message}
						class="input min-h-32 w-full"
						rows="5"
						maxlength={MAX_FEEDBACK_CHARS}
						required
						readonly={sending}
						aria-invalid={messageError ? 'true' : undefined}
						aria-describedby="feedback-message-hint{messageError ? ' feedback-message-error' : ''}"
						data-testid="feedback-message"></textarea>
					<p id="feedback-message-hint" class="text-xs text-(--text-secondary)">
						{message.length} von {MAX_FEEDBACK_CHARS} Zeichen. Bitte keine Passwörter angeben.
					</p>
					{#if messageError}
						<p
							id="feedback-message-error"
							class="mt-1 text-sm"
							style="color: var(--color-error-foreground);"
							data-testid="feedback-message-error"
						>
							{messageError}
						</p>
					{/if}
				</div>
				<div>
					<label for="feedback-category" class="mb-1 block text-sm font-medium">
						Kategorie (optional)
					</label>
					<select
						id="feedback-category"
						bind:value={category}
						class="input w-full"
						disabled={sending}
						data-testid="feedback-category"
					>
						<option value="">Keine Angabe</option>
						{#each CATEGORIES as { value, label } (value)}<option {value}>{label}</option>{/each}
					</select>
				</div>
				{#if auth.isAuthenticated && auth.user}
					<label class="flex min-h-11 items-start gap-3 text-sm">
						<input
							type="checkbox"
							bind:checked={replyToAccount}
							class="mt-1 size-4 shrink-0"
							disabled={sending}
							data-testid="feedback-reply"
						/>
						<span>
							Ihr dürft mir antworten. Dafür wird meine bestätigte Adresse
							<strong class="break-all">{auth.user.email}</strong> mitgeschickt. Ohne Häkchen erfährt
							niemand, von welchem Konto die Nachricht stammt.
						</span>
					</label>
				{:else}
					<div>
						<label for="feedback-email" class="mb-1 block text-sm font-medium">
							E-Mail-Adresse für eine Antwort (optional)
						</label>
						<input
							id="feedback-email"
							type="email"
							autocomplete="email"
							maxlength="254"
							bind:this={emailInput}
							bind:value={contactEmail}
							class="input w-full"
							readonly={sending}
							aria-invalid={emailError ? 'true' : undefined}
							aria-describedby={emailError ? 'feedback-email-error' : undefined}
							data-testid="feedback-email"
						/>
						{#if emailError}
							<p
								id="feedback-email-error"
								class="mt-1 text-sm"
								style="color: var(--color-error-foreground);"
								data-testid="feedback-email-error"
							>
								{emailError}
							</p>
						{/if}
					</div>
				{/if}
				<!-- Programs fill in every field. People neither see nor reach this one. -->
				<div class="hidden" aria-hidden="true">
					<label for="feedback-website">Website</label>
					<input
						id="feedback-website"
						type="text"
						tabindex="-1"
						autocomplete="off"
						bind:value={website}
					/>
				</div>
				<p class="text-xs text-(--text-secondary)">
					Mitgeschickt werden außerdem der Zeitpunkt, der Bereich der App, die Version und ob du
					angemeldet bist, aber keine Suchbegriffe oder Inhalte der Seite.
					<a
						href={resolve('privacy')}
						target="_blank"
						rel="noopener"
						class="link"
						data-testid="feedback-privacy"
					>
						Datenschutzerklärung (neuer Tab)
					</a>
				</p>
				<div aria-live="polite" class="text-sm empty:hidden">
					{#if error}
						<p
							role="alert"
							style="color: var(--color-error-foreground);"
							data-testid="feedback-error"
						>
							{error}
						</p>
					{:else if !offline.online}
						<p data-testid="feedback-offline">
							Du bist offline. Dein Text bleibt hier stehen, bis du ihn senden kannst.
						</p>
					{/if}
				</div>
				<div class="flex flex-wrap justify-end gap-3">
					<button
						type="button"
						class="btn variant-soft"
						onclick={() => dialog?.close()}
						data-testid="feedback-cancel"
					>
						Abbrechen
					</button>
					<button
						type="submit"
						class="btn variant-filled"
						disabled={sending || !offline.online}
						data-testid="feedback-submit"
					>
						{sending ? 'Wird gesendet …' : 'Senden'}
					</button>
				</div>
			</form>
		{/if}
	</dialog>
{/if}
