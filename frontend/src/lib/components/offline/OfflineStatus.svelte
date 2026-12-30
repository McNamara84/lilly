<script lang="ts">
	import { untrack } from 'svelte';
	import { messageForCode } from '#lib/errors/messages.js';
	import { getCachedProfile } from '#lib/offline/database.js';
	import {
		acceptConflictServerVersion,
		listConflicts,
		reapplyConflictLocalVersion
	} from '#lib/offline/collection.js';
	import type { StoredConflict } from '#lib/offline/types.js';
	import {
		getOfflineStatus,
		refreshOfflineStatus,
		synchronizeNow,
		syncState,
		syncStateLabel,
		type SyncState
	} from '#lib/offline/status.svelte.js';
	import { activateWaitingServiceWorker, getPwaState } from '#lib/offline/pwa.svelte.js';

	/** Visitors have nothing to synchronize. They only hear about a new version. */
	let { member }: { member: boolean } = $props();

	/** Saving online usually takes less time, so the line does not appear for every change. */
	const PENDING_DELAY = 2_000;
	const CONFIRMATION_TIME = 3_000;

	const status = getOfflineStatus();
	const pwa = getPwaState();
	const current = $derived(syncState(status));
	const label = $derived(syncStateLabel(status));
	/** The state that the line shows, or null while there is no line. */
	let shown = $state<SyncState | null>(null);
	let height = $state(0);
	let requested = $state(false);
	let showConflicts = $state(false);
	let conflicts = $state<StoredConflict[]>([]);
	const conflictsOpen = $derived(showConflicts && conflicts.length > 0);
	// After an error LILLY tries again every five seconds. Only a requested attempt changes the button.
	const busy = $derived(status.syncing && (shown !== 'error' || requested));

	$effect.pre(() => {
		const next = member ? current : null;
		return untrack(() => {
			if (next === 'pending' && (shown === null || shown === 'synchronized')) {
				shown = null;
				const timer = setTimeout(() => (shown = 'pending'), PENDING_DELAY);
				return () => clearTimeout(timer);
			}
			if (next !== 'synchronized') {
				shown = next;
				return;
			}
			if (shown === null) return;
			shown = 'synchronized';
			const timer = setTimeout(() => (shown = null), CONFIRMATION_TIME);
			return () => clearTimeout(timer);
		});
	});

	$effect.pre(() => {
		if (!status.syncing) requested = false;
	});

	$effect.pre(() => {
		if (member && status.conflictCount > 0) return;
		// Otherwise the next member of this device would see them.
		showConflicts = false;
		conflicts = [];
	});

	// Other elements that stick to the header keep this distance. See app.css.
	$effect(() => {
		const { style } = document.documentElement;
		style.setProperty('--status-height', `${height}px`);
		return () => style.removeProperty('--status-height');
	});

	/** The stored text may be the English one of an earlier version. */
	function explainConflict({ code }: StoredConflict): string {
		return code === 'collection_revision_conflict'
			? 'Dieser Eintrag wurde inzwischen an anderer Stelle geändert. Welcher Stand soll gelten?'
			: (messageForCode(code) ?? 'Die Änderung konnte nicht synchronisiert werden.');
	}

	async function toggleConflicts() {
		showConflicts = !conflictsOpen;
		if (!showConflicts) return;
		const profile = await getCachedProfile().catch(() => null);
		conflicts = profile ? await listConflicts(profile.id) : [];
	}

	function synchronize() {
		requested = true;
		void synchronizeNow();
	}

	async function useServer(conflict: StoredConflict) {
		await acceptConflictServerVersion(conflict);
		conflicts = conflicts.filter((item) => item.mutation_id !== conflict.mutation_id);
		await refreshOfflineStatus();
	}

	async function useLocal(conflict: StoredConflict) {
		await reapplyConflictLocalVersion(conflict);
		conflicts = conflicts.filter((item) => item.mutation_id !== conflict.mutation_id);
		await synchronizeNow();
	}
</script>

<!-- A part of the page below the header, so that it covers neither buttons nor content. -->
<div
	bind:offsetHeight={height}
	class="sticky top-14 z-46 text-sm"
	data-testid="sync-status"
	data-state={current}
>
	<div
		class={{ line: pwa.updateAvailable }}
		data-testid={pwa.updateAvailable ? 'pwa-update-notice' : undefined}
	>
		<!-- Screen readers only announce changes in an area that they already know. -->
		<p aria-live="polite">
			{#if pwa.updateAvailable}Eine neue App-Version ist verfügbar.{/if}
		</p>
		{#if pwa.updateAvailable}
			{#if pwa.updateError}<p role="alert">{pwa.updateError}</p>{/if}
			<button type="button" class="link cursor-pointer" onclick={activateWaitingServiceWorker}>
				Jetzt aktualisieren
			</button>
		{/if}
	</div>

	<div class={{ line: shown }} data-testid={shown ? 'offline-status' : undefined}>
		{#if shown === 'error' || shown === 'conflict'}
			<svg
				xmlns="http://www.w3.org/2000/svg"
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="var(--color-error-foreground)"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path
					d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4M12 17h.01"
				></path>
			</svg>
		{/if}
		<p aria-live="polite">{shown ? label : ''}</p>
		{#if shown && status.conflictCount > 0}
			<button
				type="button"
				class="link cursor-pointer"
				onclick={toggleConflicts}
				aria-expanded={conflictsOpen}
				aria-controls="conflict-panel"
				data-testid="offline-status-action"
			>
				Konflikte ansehen
			</button>
		{:else if shown === 'error' || shown === 'pending'}
			<button
				type="button"
				class="link cursor-pointer disabled:cursor-not-allowed"
				onclick={synchronize}
				disabled={busy}
				data-testid="offline-status-action"
			>
				{busy
					? 'Wird synchronisiert …'
					: shown === 'error'
						? 'Erneut versuchen'
						: 'Jetzt synchronisieren'}
			</button>
		{/if}
	</div>

	{#if conflictsOpen}
		<div
			id="conflict-panel"
			class="absolute inset-x-0 top-full mx-auto max-h-[min(60dvh,calc(100dvh-3.5rem-var(--status-height)-var(--bottom-nav-space)))] max-w-2xl overflow-auto rounded-b-lg border p-4 text-sm shadow-xl"
			style="background: var(--surface-raised); border-color: var(--border-default);"
			data-testid="conflict-panel"
		>
			<h2 class="font-semibold">Offline-Konflikte</h2>
			{#each conflicts as conflict (conflict.mutation_id)}
				<section class="mt-3 border-t pt-3" style="border-color: var(--glass-border);">
					<p>{explainConflict(conflict)}</p>
					<div class="mt-2 grid grid-cols-2 gap-2 text-xs">
						<div>
							<strong>Server</strong>
							<p>{conflict.server_entry?.status ?? 'Kein Eintrag'}</p>
							<p>{conflict.server_entry?.condition_grade ?? '–'}</p>
						</div>
						<div>
							<strong>Lokal</strong>
							<p>
								{conflict.mutation.operation === 'update'
									? (conflict.mutation.changes.status ?? 'unverändert')
									: (conflict.mutation.entry.status ?? 'owned')}
							</p>
							<p>
								{conflict.mutation.operation === 'update'
									? (conflict.mutation.changes.condition_grade ?? 'unverändert')
									: (conflict.mutation.entry.condition_grade ?? '–')}
							</p>
						</div>
					</div>
					<div class="mt-2 flex flex-wrap gap-2">
						<button class="cursor-pointer underline" onclick={() => useServer(conflict)}>
							Serverstand übernehmen
						</button>
						{#if conflict.mutation.operation === 'update' && conflict.server_entry}
							<button class="cursor-pointer underline" onclick={() => useLocal(conflict)}>
								Lokalen Stand erneut anwenden
							</button>
						{/if}
					</div>
				</section>
			{/each}
		</div>
	{/if}
</div>

<style>
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0 0.75rem;
		padding: 0.125rem 1rem;
		/* Nearly opaque, like the bottom navigation: the content scrolls behind it. */
		background: color-mix(in srgb, var(--surface-raised) 92%, transparent);
		backdrop-filter: blur(20px);
		border-bottom: 1px solid var(--border-default);
		text-align: center;
	}

	.line button {
		min-height: 2rem;
	}
</style>
