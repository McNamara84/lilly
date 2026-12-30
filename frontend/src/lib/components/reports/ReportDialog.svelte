<script lang="ts" generics="T extends string">
	import { tick } from 'svelte';
	import { MAX_REPORT_NOTE_CHARS, ReportError } from '#lib/api/reports.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import type { ReasonOption } from '#lib/reports/reasons.js';

	/** Mount the dialog to open it. It asks to be removed through `onclose`. */
	let {
		heading,
		hint,
		done,
		reasons,
		send,
		onclose
	}: {
		heading: string;
		hint: string;
		/** Shown after the report was stored. */
		done: string;
		reasons: ReasonOption<T>[];
		send: (reason: T, note: string | null) => Promise<void>;
		onclose: () => void;
	} = $props();

	const offline = getOfflineStatus();
	const id = $props.id();

	let dialog = $state<HTMLDialogElement>();
	let reason = $state<T | null>(null);
	let note = $state('');
	let sending = $state(false);
	let finished = $state<string | null>(null);
	let reasonError = $state(false);
	let error = $state('');

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		error = '';
		reasonError = reason === null;
		if (reason === null) {
			dialog?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
			return;
		}
		sending = true;
		try {
			await send(reason, note.trim() || null);
			finished = done;
		} catch (cause) {
			const text = errorMessage(cause, 'Die Meldung konnte nicht gesendet werden.');
			// The earlier report counts, for example after a lost answer.
			if (cause instanceof ReportError && cause.code === 'already_reported') finished = text;
			else error = text;
		} finally {
			sending = false;
		}
		if (!finished) return;
		await tick();
		dialog?.querySelector<HTMLButtonElement>('button')?.focus();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach (element) => element.showModal()}
	class="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),32rem)] overflow-y-auto rounded-xl border border-(--glass-border) p-5 text-left text-(--text-primary) backdrop:bg-black/60 sm:p-6"
	style="background-color: var(--surface-raised);"
	aria-labelledby="{id}-heading"
	aria-describedby={finished ? undefined : `${id}-hint`}
	{onclose}
	data-testid="report-dialog"
>
	<h2 id="{id}-heading" class="text-xl font-bold">{heading}</h2>
	{#if finished}
		<p class="mt-3" role="status" data-testid="report-done">{finished}</p>
		<div class="mt-5 flex justify-end">
			<button
				type="button"
				class="btn variant-filled"
				onclick={() => dialog?.close()}
				data-testid="report-close"
			>
				Schließen
			</button>
		</div>
	{:else}
		<p id="{id}-hint" class="mt-2 text-sm text-(--text-secondary)">{hint}</p>
		<form class="mt-4 space-y-4" onsubmit={submit} novalidate>
			<fieldset
				disabled={sending}
				aria-describedby={reasonError ? `${id}-reason-error` : undefined}
			>
				<legend class="mb-1 text-sm font-medium">Warum meldest du das?</legend>
				{#each reasons as option (option.value)}
					<label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
						<input
							type="radio"
							name="{id}-reason"
							value={option.value}
							bind:group={reason}
							onchange={() => (reasonError = false)}
							class="size-4 shrink-0"
							data-testid="report-reason-{option.value}"
						/>
						{option.label}
					</label>
				{/each}
				{#if reasonError}
					<p
						id="{id}-reason-error"
						class="mt-1 text-sm"
						role="alert"
						style="color: var(--color-error-foreground);"
						data-testid="report-reason-error"
					>
						Bitte wähle einen Grund.
					</p>
				{/if}
			</fieldset>
			<div>
				<label for="{id}-note" class="mb-1 block text-sm font-medium">
					Was sollten wir wissen? (optional)
				</label>
				<textarea
					id="{id}-note"
					bind:value={note}
					class="input min-h-24 w-full"
					rows="3"
					maxlength={MAX_REPORT_NOTE_CHARS}
					readonly={sending}
					aria-describedby="{id}-note-hint"
					data-testid="report-note"></textarea>
				<p id="{id}-note-hint" class="text-xs text-(--text-secondary)">
					{note.length} von {MAX_REPORT_NOTE_CHARS} Zeichen. Nur Admins lesen das. Mit der Entscheidung
					wird der Text gelöscht.
				</p>
			</div>
			<div aria-live="polite" class="text-sm empty:hidden">
				{#if error}
					<p role="alert" style="color: var(--color-error-foreground);" data-testid="report-error">
						{error}
					</p>
				{:else if !offline.online}
					<p data-testid="report-offline">
						Du bist offline. Du kannst die Meldung senden, sobald du wieder verbunden bist.
					</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-3">
				<button
					type="button"
					class="btn variant-soft"
					onclick={() => dialog?.close()}
					data-testid="report-cancel"
				>
					Abbrechen
				</button>
				<button
					type="submit"
					class="btn variant-filled"
					disabled={sending || !offline.online}
					data-testid="report-submit"
				>
					{sending ? 'Wird gesendet …' : 'Melden'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
