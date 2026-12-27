<script lang="ts">
	import {
		setReadingStatus,
		type NovelReadingStatus,
		type ReadingStatus
	} from '#lib/api/reading.js';

	interface Props {
		novel_id: number;
		label?: string;
		read: boolean;
		/** The status is unknown or cannot be changed at the moment. */
		unavailable?: boolean;
		/** Element that explains the switch. */
		described_by?: string;
		onsaved: (saved: NovelReadingStatus) => void;
	}

	let {
		novel_id,
		label = 'Gelesen',
		read,
		unavailable = false,
		described_by,
		onsaved
	}: Props = $props();

	let saving = $state(false);
	let error = $state<string | null>(null);

	async function toggle() {
		if (saving || unavailable) return;
		const status: ReadingStatus = read ? 'unread' : 'read';
		saving = true;
		error = null;
		try {
			onsaved(await setReadingStatus(novel_id, status));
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
		aria-checked={read}
		aria-disabled={saving || unavailable}
		aria-describedby={described_by}
		onclick={toggle}
		class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
		style="background: var(--glass); border: 1px solid {read
			? 'var(--color-status-read)'
			: 'var(--glass-border)'}; color: var(--text-primary);"
		data-testid="reading-toggle"
	>
		<span class="min-w-0 break-words">{label}</span>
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
