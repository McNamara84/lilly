<script lang="ts">
	import {
		setReadingStatus,
		type IssueReadingStatus,
		type ReadingStatus
	} from '#lib/api/reading.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';

	interface Props {
		issue_id: number;
		/** Null while the status is unknown, for example after a failed request. */
		read: boolean | null;
		onsaved: (saved: IssueReadingStatus) => void;
	}

	let { issue_id, read, onsaved }: Props = $props();

	const offlineStatus = getOfflineStatus();
	const hintId = $props.id();
	let saving = $state(false);
	let error = $state<string | null>(null);

	const unavailable = $derived(!offlineStatus.online || read === null);
	const hint = $derived(
		!offlineStatus.online
			? 'Der Lesestatus benötigt eine Internetverbindung.'
			: read === null
				? 'Der Lesestatus ist gerade nicht verfügbar.'
				: 'Wird sofort gespeichert und ändert deine Sammlung nicht.'
	);

	async function toggle() {
		if (saving || unavailable) return;
		const status: ReadingStatus = read ? 'unread' : 'read';
		saving = true;
		error = null;
		try {
			onsaved(await setReadingStatus(issue_id, status));
		} catch (cause) {
			error =
				cause instanceof Error && !(cause instanceof TypeError)
					? cause.message
					: 'Der Lesestatus konnte nicht gespeichert werden.';
		} finally {
			saving = false;
		}
	}
</script>

<div>
	<!-- aria-disabled keeps keyboard focus on the switch while a change is being saved. -->
	<button
		type="button"
		role="switch"
		aria-checked={read === true}
		aria-disabled={saving || unavailable}
		aria-describedby={hintId}
		onclick={toggle}
		class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
		style="background: var(--glass); border: 1px solid {read
			? 'var(--color-status-read)'
			: 'var(--glass-border)'}; color: var(--text-primary);"
		data-testid="reading-toggle"
	>
		<span>Gelesen</span>
		<span
			class={[
				'flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5',
				read && 'justify-end'
			]}
			style="border-color: var(--text-tertiary); background: {read
				? 'var(--color-status-read)'
				: 'transparent'};"
			aria-hidden="true"
		>
			<span
				class="flex h-4.5 w-4.5 items-center justify-center rounded-full text-[10px] font-bold"
				style={read ? 'background: #000; color: #fff;' : 'background: var(--text-tertiary);'}
			>
				{read ? '✓' : ''}
			</span>
		</span>
	</button>
	<p id={hintId} class="mt-1 text-[10px]" style="color: var(--text-tertiary);">{hint}</p>
	{#if error}
		<p
			class="mt-1 text-xs"
			role="alert"
			style="color: var(--color-error-foreground);"
			data-testid="reading-error"
		>
			{error}
		</p>
	{/if}
</div>
