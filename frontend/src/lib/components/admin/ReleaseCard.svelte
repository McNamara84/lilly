<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ActivationEligibility, ReviewOutcomeCounts } from '#lib/api/admin.js';
	import { messageForCode } from '#lib/errors/messages.js';

	interface Props {
		heading: string;
		/** A series is released with its main edition, further editions one by one. */
		kind: 'series' | 'edition';
		active: boolean;
		outcomes: ReviewOutcomeCounts;
		warning_count: number;
		blocking_count: number;
		eligibility: ActivationEligibility;
		sample_issue_numbers: number[];
		pending: boolean;
		testid: string;
		onrelease: (acknowledgeWarnings: boolean) => void;
		children?: Snippet;
	}

	let {
		heading,
		kind,
		active,
		outcomes,
		warning_count,
		blocking_count,
		eligibility,
		sample_issue_numbers,
		pending,
		testid,
		onrelease,
		children
	}: Props = $props();

	let acknowledgeWarnings = $state(false);
	const subject = $derived(kind === 'series' ? 'Serie' : 'Auflage');
</script>

<div class="glass-elevated p-5 rounded-lg mb-5" data-testid={testid}>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h2 class="text-lg font-semibold" style="color: var(--text-primary);">{heading}</h2>
		<span class="text-sm" style="color: var(--text-secondary);">
			{warning_count} Warnungen · {blocking_count} Blocker
		</span>
	</div>
	{@render children?.()}
	<p class="mt-2 text-sm" style="color: var(--text-secondary);">
		{outcomes.created} neu, {outcomes.updated} geändert, {outcomes.unchanged} unverändert,
		{outcomes.skipped} übersprungen, {outcomes.failed} fehlgeschlagen
	</p>
	<p class="mt-1 text-sm" style="color: var(--text-secondary);" data-testid="sample-numbers">
		Angeheftete Stichprobe: {sample_issue_numbers.map((number) => `#${number}`).join(', ') || '–'}
	</p>

	{#if !active && eligibility.reasons.length > 0}
		<ul
			class="mt-4 p-3 rounded text-sm list-disc pl-8"
			style="background-color: var(--surface-overlay); color: var(--color-error-foreground);"
			data-testid="activation-blockers"
		>
			{#each eligibility.reasons as reason (reason.code)}
				<li>{messageForCode(reason.code) ?? 'Der Import kann nicht freigegeben werden.'}</li>
			{/each}
		</ul>
	{/if}

	{#if !active && eligibility.requires_acknowledgement}
		<label
			class="mt-4 flex items-start gap-2 p-3 rounded text-sm"
			style="background-color: var(--surface-overlay); color: var(--text-primary);"
			data-testid="warning-acknowledgement"
		>
			<input type="checkbox" bind:checked={acknowledgeWarnings} />
			<span>Ich habe alle Warnungen geprüft und gebe die {subject} trotzdem frei.</span>
		</label>
	{/if}

	<div class="mt-4">
		{#if active}
			<span class="font-medium" data-testid="{kind}-active-message">
				{subject} ist veröffentlicht.
			</span>
		{:else}
			<button
				onclick={() => onrelease(acknowledgeWarnings)}
				disabled={!eligibility.eligible ||
					pending ||
					(eligibility.requires_acknowledgement && !acknowledgeWarnings)}
				class="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
				style="background-color: var(--color-brand-700); color: white;"
				data-testid="activate-{kind}-button"
			>
				{kind === 'series' ? 'Geprüften Import freigeben' : `${heading} freigeben`}
			</button>
		{/if}
	</div>
</div>
