<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { absorbDoubleClick } from '#lib/utils/double-click.js';

	/** Mount the dialog to open it. It asks to be removed through `onclose`. */
	interface Props {
		heading: string;
		/** Names the action, never "OK". */
		confirm_label: string;
		cancel_label?: string;
		/** A rejection keeps the dialog open and shows its message. */
		onconfirm: () => void | Promise<void>;
		/** Also called after a successful confirmation. */
		onclose: () => void;
		/** Explains the consequence. */
		children: Snippet;
	}

	let {
		heading,
		confirm_label,
		cancel_label = 'Abbrechen',
		onconfirm,
		onclose,
		children
	}: Props = $props();

	const id = $props.id();

	let dialog = $state<HTMLDialogElement>();
	let confirmButton = $state<HTMLButtonElement>();
	let pending = $state(false);
	let error = $state('');

	async function confirm() {
		if (pending) return;
		pending = true;
		error = '';
		try {
			await onconfirm();
			pending = false;
			// Only closing it here lets the browser return the focus.
			dialog?.close();
		} catch (cause) {
			error =
				cause instanceof Error && cause.message
					? cause.message
					: 'Das hat gerade nicht funktioniert. Bitte versuche es erneut.';
			pending = false;
			await tick();
			confirmButton?.focus();
		}
	}

	function handleClosed(event: Event & { currentTarget: HTMLDialogElement }) {
		// The event follows a moment after closing. By then another question may have replaced this one.
		if (!event.currentTarget.isConnected) return;
		// Browsers ignore the page when Escape is pressed again and again.
		if (pending) event.currentTarget.showModal();
		else onclose();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach (element) => element.showModal()}
	{@attach absorbDoubleClick}
	role="alertdialog"
	class="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),28rem)] overflow-y-auto rounded-xl border border-(--glass-border) p-5 text-left text-(--text-primary) backdrop:bg-black/60 sm:p-6"
	style="background-color: var(--surface-raised);"
	aria-labelledby="{id}-heading"
	aria-describedby="{id}-text"
	oncancel={(event) => {
		if (pending) event.preventDefault();
	}}
	onclose={handleClosed}
	data-testid="confirm-dialog"
>
	<h2 id="{id}-heading" class="text-lg font-bold">{heading}</h2>
	<div id="{id}-text" class="mt-2 space-y-2 text-sm text-(--text-secondary)">
		{@render children()}
	</div>
	{#if error}
		<p
			class="mt-3 text-sm"
			role="alert"
			style="color: var(--color-error-foreground);"
			data-testid="confirm-error"
		>
			{error}
		</p>
	{/if}
	<!-- The harmless button comes first, so that it receives the focus. -->
	<div class="mt-5 flex flex-wrap justify-end gap-3">
		<button
			type="button"
			class="btn variant-soft"
			disabled={pending}
			onclick={() => dialog?.close()}
			data-testid="cancel-button"
		>
			{cancel_label}
		</button>
		<button
			bind:this={confirmButton}
			type="button"
			class="btn variant-filled"
			disabled={pending}
			onclick={confirm}
			data-testid="confirm-button"
		>
			{confirm_label}
		</button>
	</div>
</dialog>
