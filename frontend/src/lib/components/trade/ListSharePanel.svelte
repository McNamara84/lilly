<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		fetchListShares,
		updateListShare,
		type ListShare,
		type SharedListType
	} from '#lib/api/list-shares.js';
	import { errorMessage } from '#lib/errors/index.js';

	let { list }: { list: SharedListType } = $props();

	let saved = $state<ListShare | null>(null);
	let enabled = $state(false);
	let showEdition = $state(false);
	let showCondition = $state(false);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let message = $state<string | null>(null);
	let linkInput = $state<HTMLInputElement>();

	const listName = $derived(list === 'wanted' ? 'Wunschliste' : 'Tauschliste');
	const link = $derived(
		saved?.token ? new URL(resolve(`shared/${saved.token}`), window.location.origin).href : null
	);

	onMount(async () => {
		try {
			apply((await fetchListShares())[list]);
		} catch (cause) {
			error = errorMessage(cause, 'Die Freigabe konnte nicht geladen werden.');
		}
	});

	function apply(share: ListShare) {
		saved = share;
		enabled = share.enabled;
		showEdition = share.show_edition;
		showCondition = share.show_condition;
	}

	async function save() {
		saving = true;
		error = null;
		message = null;
		try {
			apply(
				await updateListShare(list, {
					enabled,
					show_edition: showEdition,
					show_condition: showCondition
				})
			);
			message = enabled ? 'Freigabe gespeichert.' : 'Der Link ist abgeschaltet.';
		} catch (cause) {
			error = errorMessage(cause, 'Die Freigabe konnte nicht gespeichert werden.');
		} finally {
			saving = false;
		}
	}

	async function copyLink() {
		if (!link) return;
		try {
			await navigator.clipboard.writeText(link);
			message = 'Link kopiert.';
		} catch {
			// The clipboard needs HTTPS and permission; the selected text can still be copied.
			linkInput?.select();
			message = 'Bitte kopiere den markierten Link selbst.';
		}
	}
</script>

<details class="glass-elevated mb-6 rounded-xl p-4" data-testid="list-share-panel">
	<summary class="cursor-pointer font-semibold" data-testid="list-share-summary">
		{listName} per Link teilen
		{#if saved}
			<span class="text-sm font-normal" style="color: var(--text-secondary);">
				– {saved.enabled ? 'aktiv' : 'aus'}
			</span>
		{/if}
	</summary>

	{#if saved}
		<p class="mt-3 text-sm" style="color: var(--text-secondary);">
			Wer den Link kennt, kann die Liste ohne Anmeldung ansehen. Notizen, Fotos und deine
			E-Mail-Adresse werden nie gezeigt, dein Anzeigename nur bei öffentlichem Profil.
		</p>

		<div class="mt-4 space-y-3 text-sm">
			<label class="flex cursor-pointer items-center gap-3">
				<input
					type="checkbox"
					bind:checked={enabled}
					disabled={saving}
					class="h-5 w-5"
					data-testid="list-share-enabled"
				/>
				Link aktivieren
			</label>
			<label class="flex cursor-pointer items-center gap-3">
				<input
					type="checkbox"
					bind:checked={showEdition}
					disabled={saving}
					class="h-5 w-5"
					data-testid="list-share-edition"
				/>
				Auflage anzeigen
			</label>
			{#if list === 'trade'}
				<label class="flex cursor-pointer items-center gap-3">
					<input
						type="checkbox"
						bind:checked={showCondition}
						disabled={saving}
						class="h-5 w-5"
						data-testid="list-share-condition"
					/>
					Zustand anzeigen
				</label>
			{/if}
		</div>

		<button
			type="button"
			onclick={save}
			disabled={saving}
			class="mt-4 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
			style="background: var(--color-brand-500); color: #000;"
			data-testid="list-share-save"
		>
			{saving ? 'Speichern …' : 'Freigabe speichern'}
		</button>

		{#if saved.token}
			<div class="mt-4 flex flex-wrap items-center gap-3">
				<input
					bind:this={linkInput}
					type="text"
					readonly
					value={link}
					aria-label="Öffentlicher Link zur {listName}"
					class="min-w-0 flex-1 basis-64 rounded-lg border px-3 py-2 text-sm"
					style="background: var(--surface-raised); border-color: var(--glass-border); color: var(--text-primary);"
					data-testid="list-share-link"
				/>
				<button
					type="button"
					onclick={copyLink}
					class="cursor-pointer text-sm underline"
					data-testid="list-share-copy"
				>
					Link kopieren
				</button>
				<a
					href={resolve(`shared/${saved.token}`)}
					class="text-sm underline"
					data-testid="list-share-open"
				>
					Ansehen
				</a>
			</div>
		{/if}
	{:else if !error}
		<p class="mt-3 text-sm">Freigabe wird geladen …</p>
	{/if}

	<p class="mt-3 text-sm" role="status" data-testid="list-share-message">{message}</p>
	{#if error}
		<p
			class="mt-3 text-sm"
			role="alert"
			style="color: var(--color-error-foreground);"
			data-testid="list-share-error"
		>
			{error}
		</p>
	{/if}
</details>
