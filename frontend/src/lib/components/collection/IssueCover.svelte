<script lang="ts">
	import { coverEditionNote, issueNumberLabel } from '#lib/collection/editions.js';

	interface Props {
		src: string | null | undefined;
		/** Edition or earlier publication of the cover if the issue has none of its own. */
		cover_edition?: string | null;
		issue_number: number;
		issue_number_end?: number | null;
		title: string;
		series_name?: string | null;
		/** Must define the size so a missing or slow cover never shifts the layout. */
		class: string;
		priority?: boolean;
		/** Pales the image of an issue that is not there. Its text stays readable. */
		faded?: boolean;
		/** True while the placeholder replaces a missing or unavailable cover. */
		showing_placeholder?: boolean;
		testid?: string;
	}

	let {
		src,
		cover_edition = null,
		issue_number,
		issue_number_end = null,
		title,
		series_name = null,
		class: className,
		priority = false,
		faded = false,
		showing_placeholder = $bindable(false),
		testid
	}: Props = $props();

	let failedSrc = $state<string | null>(null);
	const number = $derived(issueNumberLabel({ issue_number, issue_number_end }));
	const visibleSrc = $derived(src && src !== failedSrc ? src : null);
	const note = $derived(coverEditionNote(cover_edition));

	$effect.pre(() => {
		showing_placeholder = visibleSrc === null;
	});
</script>

{#snippet image(classes: string)}
	<img
		src={visibleSrc}
		alt="Cover von {series_name ? `${series_name} ` : ''}#{number}: {title}"
		class={[classes, 'object-cover', faded && 'opacity-40']}
		loading={priority ? 'eager' : 'lazy'}
		fetchpriority={priority ? 'high' : undefined}
		onerror={() => (failedSrc = visibleSrc)}
		data-testid={testid}
	/>
{/snippet}

{#if visibleSrc && note}
	<div class="{className} relative overflow-hidden">
		{@render image('h-full w-full')}
		<span
			class="absolute inset-x-0 bottom-0 px-1 py-0.5 text-center text-[10px] leading-tight text-balance"
			style="background: #1f2937; color: #f8fafc;"
			data-testid="cover-edition-note"
		>
			{note}
		</span>
	</div>
{:else if visibleSrc}
	{@render image(className)}
{:else}
	<div
		class="{className} flex flex-col items-center justify-center gap-1 text-center text-sm"
		style={faded
			? 'background: var(--surface-raised); color: var(--text-secondary);'
			: 'background: #1f2937; color: #cbd5e1;'}
		role="img"
		aria-label="Kein Cover verfügbar"
		data-testid={testid}
	>
		<span>#{number}</span>
		<span class="text-[10px]">Kein Cover</span>
	</div>
{/if}
