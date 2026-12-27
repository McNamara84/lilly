<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Series } from '#lib/api/series.js';
	import { activeEditions, editionParameter } from '#lib/collection/editions.js';

	interface Props {
		series: Pick<Series, 'active_editions'>;
		/** Edition in the address, or null without one. */
		selected: string | null;
		/** Address of the page with this edition, or without one. */
		href: (edition: string | undefined) => string;
		/**
		 * Adds a choice for all editions together, which an address without an edition stands for.
		 * Otherwise that address shows the main edition.
		 */
		any_label?: string;
		/** Describes the selection. Screen readers announce it after a change. */
		children?: Snippet;
	}

	let { series, selected, href, any_label, children }: Props = $props();

	const editions = $derived(activeEditions(series));
	const options = $derived([
		...(any_label ? [{ label: any_label, value: undefined, current: selected === null }] : []),
		...editions.map((edition) => ({
			label: edition.name,
			value: any_label ? edition.key : editionParameter(edition),
			current: selected === edition.key || (selected === null && !any_label && edition.is_main)
		}))
	]);
	const isUnknown = $derived(
		selected !== null && !editions.some((edition) => edition.key === selected)
	);
</script>

{#if editions.length > 1}
	<nav class="mb-4" aria-label="Auflage" data-testid="edition-switch">
		<ul class="flex flex-wrap gap-2">
			{#each options as option (option.value ?? '')}
				<li>
					<!-- Without a reset, the focus stays on the link and the page does not jump. -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -- the page resolves the address -->
					<a
						href={href(option.value)}
						data-sveltekit-reset="false"
						aria-current={option.current ? 'true' : undefined}
						class="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
						style={option.current
							? 'background: var(--color-brand-500); border: 1px solid var(--color-brand-500); color: #000;'
							: 'background: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);'}
					>
						{#if option.current}<span class="mr-1" aria-hidden="true">✓</span>{/if}
						{option.label}
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</li>
			{/each}
		</ul>
	</nav>
{/if}

{#if isUnknown}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- the page resolves the address -->
	<p class="glass-elevated mb-4 rounded-lg p-4 text-sm" role="alert" data-testid="edition-unknown">
		Diese Auflage ist nicht verfügbar.
		<a class="underline" href={href(undefined)}>{any_label ?? editions[0].name} anzeigen</a>
	</p>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{:else if children && editions.length > 1}
	<div
		class="mb-4 text-sm"
		style="color: var(--text-secondary);"
		aria-live="polite"
		data-testid="edition-hint"
	>
		{@render children()}
	</div>
{/if}
