<script lang="ts">
	import ActionMessage, { type ActionResult } from '#lib/components/ui/ActionMessage.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { getPwaState, promptInstall } from '#lib/offline/pwa.svelte.js';
	import { getOfflineStatus, synchronizeDevice } from '#lib/offline/status.svelte.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	const status = getOfflineStatus();
	const pwa = getPwaState();
	let synchronizing = $state(false);
	let result = $state<ActionResult | null>(null);

	function formatTime(value: string): string {
		return parseApiTimestamp(value).toLocaleString('de-DE', {
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	}

	async function synchronize() {
		synchronizing = true;
		result = null;
		try {
			await synchronizeDevice();
			if (status.pendingCount > 0)
				// Another tab is sending them.
				result = {
					kind: 'error',
					text: 'Deine Änderungen werden noch übertragen. Versuche es gleich noch einmal.'
				};
			// The line below the header asks about conflicts.
			else if (status.conflictCount === 0)
				result = { kind: 'success', text: 'Deine Sammlung ist auf dem neuesten Stand.' };
		} catch (cause) {
			result = {
				kind: 'error',
				text: errorMessage(cause, 'Die Sammlung konnte nicht synchronisiert werden.')
			};
		} finally {
			synchronizing = false;
		}
	}
</script>

<section
	class="glass-elevated mt-6 rounded-lg p-6"
	aria-labelledby="device-heading"
	data-testid="device-settings"
>
	<h2 id="device-heading" class="mb-2 text-lg font-semibold">Auf diesem Gerät</h2>
	<p class="mb-2 text-sm" style="color: var(--text-secondary);">
		LILLY speichert deine Sammlung auf diesem Gerät, damit du sie auch ohne Internetverbindung
		nutzen kannst.
	</p>
	<p class="mb-5 text-sm" data-testid="last-synced">
		{#if status.lastSyncedAt}
			Letzter Abgleich:
			<time datetime={status.lastSyncedAt}>{formatTime(status.lastSyncedAt)}</time>
		{:else}
			Noch nicht abgeglichen
		{/if}
	</p>
	<div class="flex flex-wrap items-center gap-3">
		<button
			type="button"
			class="btn variant-soft cursor-pointer text-sm"
			disabled={!status.online || synchronizing}
			aria-describedby={status.online ? undefined : 'synchronize-hint'}
			onclick={synchronize}
			data-testid="synchronize-button"
		>
			{synchronizing ? 'Wird synchronisiert …' : 'Jetzt synchronisieren'}
		</button>
		{#if pwa.canInstall}
			<button
				type="button"
				class="btn variant-soft cursor-pointer text-sm"
				onclick={promptInstall}
				data-testid="profile-install-button"
			>
				LILLY installieren
			</button>
		{/if}
	</div>
	{#if !status.online}
		<p id="synchronize-hint" class="mt-3 text-sm" style="color: var(--text-secondary);">
			Dafür brauchst du eine Internetverbindung.
		</p>
	{/if}
	<ActionMessage {result} testid="synchronize-message" />
</section>
