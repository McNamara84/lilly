<script lang="ts">
	import {
		formatReleaseDate,
		releaseDay,
		releases as published,
		type Release
	} from '#lib/changelog.js';

	interface Props {
		/** Heading level that fits the surrounding page. */
		level?: 2 | 3;
		releases?: Release[];
		today?: string;
	}

	let { level = 2, releases = published, today = releaseDay() }: Props = $props();

	const latest = $derived(releases[0]);
	const older = $derived(releases.slice(1));
</script>

{#snippet entry(release: Release)}
	<svelte:element
		this={`h${level + 1}`}
		class="text-sm font-medium"
		style="color: var(--text-primary);"
	>
		{release.title}
	</svelte:element>
	<p class="text-xs" style="color: var(--text-tertiary);">
		Version {release.version} · {release.date > today ? 'geplant für den' : 'veröffentlicht am'}
		<time datetime={release.date}>{formatReleaseDate(release.date)}</time>
	</p>
	<p class="mt-1 text-sm" style="color: var(--text-secondary);">{release.summary}</p>
	{#if release.notes.length > 0}
		<details class="mt-1 text-sm" style="color: var(--text-secondary);">
			<summary class="cursor-pointer py-1" style="color: var(--text-primary);">
				Mehr zu Version {release.version}
			</summary>
			<ul class="list-disc space-y-1 pl-5">
				{#each release.notes as note (note)}
					<li>{note}</li>
				{/each}
			</ul>
		</details>
	{/if}
{/snippet}

{#if latest}
	<section
		class="glass-elevated w-full rounded-lg p-4 text-left"
		aria-labelledby="release-notes-heading"
		data-testid="release-notes"
	>
		<svelte:element
			this={`h${level}`}
			id="release-notes-heading"
			class="mb-2 text-xs font-semibold"
			style="color: var(--text-tertiary);"
		>
			Neuigkeiten
		</svelte:element>
		{@render entry(latest)}
		{#if older.length > 0}
			<details class="mt-2 text-sm" data-testid="older-releases">
				<summary class="cursor-pointer py-1" style="color: var(--text-primary);">
					Ältere Versionen ({older.length})
				</summary>
				<ol class="mt-1 space-y-3">
					{#each older as release (release.version)}
						<li>{@render entry(release)}</li>
					{/each}
				</ol>
			</details>
		{/if}
	</section>
{/if}
