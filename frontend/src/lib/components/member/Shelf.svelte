<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CollectionEntry } from '#lib/api/collection.js';
	import { issueNumberLabel } from '#lib/collection/editions.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	let { entries }: { entries: CollectionEntry[] } = $props();
</script>

<section data-testid="member-shelf">
	<div class="flex items-center justify-between flex-wrap gap-2 mb-4">
		<h2>Aus deinem Regal</h2>
		<a href={resolve('collection')} class="member-link">
			Zur Sammlung<img class="ink-icon" src="/member/arrow.svg" alt="" />
		</a>
	</div>
	<div class="shelf">
		{#each entries as entry (entry.id)}
			<a href={resolve(`issues/${entry.issue_id}`)} class="min-w-0">
				<IssueCover
					src={entry.cover_local_path}
					cover_edition={entry.cover_edition}
					issue_number={entry.issue_number}
					issue_number_end={entry.issue_number_end}
					series_name={entry.series_name}
					title={entry.title}
					class="aspect-[2/3] w-full shadow-md rounded-sm"
				/>
				<span class="tagline">
					{featureFor(entry.series_name)?.name ?? entry.series_name} · Heft {issueNumberLabel(
						entry
					)}
				</span>
				<strong>{entry.title}</strong>
			</a>
		{/each}
	</div>
</section>

<style>
	.tagline {
		display: block;
		margin: 0.625rem 0 0.25rem;
	}
	strong {
		display: block;
		font-size: 1.125rem;
		line-height: 1.35;
	}
	.shelf a:hover strong {
		text-decoration: underline;
	}
	@media (width<36rem) {
		.member-link {
			font-size: 0.94rem;
		}
		.tagline {
			font-size: 0.94rem;
		}
		strong {
			font-size: 1.0625rem;
		}
	}
</style>
