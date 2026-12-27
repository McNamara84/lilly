<script lang="ts">
	import { issueNumberLabel } from '#lib/collection/editions.js';

	interface Props {
		src: string | null | undefined;
		issue_number: number;
		issue_number_end?: number | null;
		title: string;
		series_name?: string | null;
		/** Must define the size so a missing or slow cover never shifts the layout. */
		class: string;
		priority?: boolean;
		/** True while the placeholder replaces a missing or unavailable cover. */
		showing_placeholder?: boolean;
		testid?: string;
	}

	let {
		src,
		issue_number,
		issue_number_end = null,
		title,
		series_name = null,
		class: className,
		priority = false,
		showing_placeholder = $bindable(false),
		testid
	}: Props = $props();

	let failedSrc = $state<string | null>(null);
	const number = $derived(issueNumberLabel({ issue_number, issue_number_end }));
	const visibleSrc = $derived(src && src !== failedSrc ? src : null);

	$effect.pre(() => {
		showing_placeholder = visibleSrc === null;
	});
</script>

{#if visibleSrc}
	<img
		src={visibleSrc}
		alt="Cover von {series_name ? `${series_name} ` : ''}#{number}: {title}"
		class="{className} object-cover"
		loading={priority ? 'eager' : 'lazy'}
		fetchpriority={priority ? 'high' : undefined}
		onerror={() => (failedSrc = visibleSrc)}
		data-testid={testid}
	/>
{:else}
	<div
		class="{className} flex flex-col items-center justify-center gap-1 text-center text-sm"
		style="background: #1f2937; color: #cbd5e1;"
		role="img"
		aria-label="Kein Cover verfügbar"
		data-testid={testid}
	>
		<span>#{number}</span>
		<span class="text-[10px]">Kein Cover</span>
	</div>
{/if}
