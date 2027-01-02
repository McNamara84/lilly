<script lang="ts">
	import { page } from '$app/state';
	import type { Issue, Series } from '#lib/api/series.js';
	import { editionLabel, issueNumberLabel } from '#lib/collection/editions.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import { withReturnPath } from '#lib/utils/sign-in-return.js';
	let { issue, series }: { issue: Issue; series: Series | null | undefined } = $props();
	const target = $derived(page.url.pathname + page.url.search);
	const facts = $derived([
		['Autor', issue.authors?.join(', ')],
		[
			'Erschienen',
			issue.published_at &&
				new Date(issue.published_at).toLocaleDateString('de-DE', {
					timeZone: 'UTC',
					day: '2-digit',
					month: '2-digit',
					year: 'numeric'
				})
		],
		['Verlag', series?.publisher],
		['Titelbild', issue.cover_artists?.join(', ')],
		['Ausgabe', issue.edition?.name],
		['Zyklus', issue.cycle],
		['Schlagwörter', issue.keywords?.join(', ')]
	] as const);
</script>

<header data-testid="issue-detail-header">
	<div class="cover">
		<IssueCover
			src={issue.cover_local_path}
			cover_edition={issue.cover_edition}
			issue_number={issue.issue_number}
			issue_number_end={issue.issue_number_end}
			title={issue.title}
			series_name={series?.name}
			class="feature-cover aspect-[2/3] rounded-sm"
			priority
			testid="issue-detail-cover"
		/>
	</div>
	<div>
		<p class="category" data-testid="issue-detail-number">
			{#if series}{series.name} /
			{/if}
			{[`Heft #${issueNumberLabel(issue)}`, editionLabel(issue, 'owned')]
				.filter(Boolean)
				.join(' · ')}
		</p>
		<h1>{issue.title}</h1>
		<dl>
			{#each facts as [label, value] (label)}
				{#if value}
					<div class="fact">
						<dt>{label}</dt>
						<dd>{value}</dd>
					</div>
				{/if}
			{/each}
		</dl>
		<section>
			<h2>Hast du dieses Heft?</h2>
			<p>Melde dich an, um das Heft zu erfassen, zu suchen oder zum Tausch anzubieten.</p>
			<div class="flex flex-wrap gap-x-6 gap-y-2 items-center">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
				<a class="public-action" href={withReturnPath('login', target)}>
					Anmelden <img src="/public/arrow-small.svg" alt="" />
				</a>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
				<a class="public-link underline" href={withReturnPath('register', target)}>
					Konto erstellen
				</a>
			</div>
		</section>
		{#if issue.source_wiki_url}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- external catalogue source -->
			<a
				href={issue.source_wiki_url}
				target="_blank"
				rel="noopener noreferrer"
				class="public-link"
				data-testid="issue-detail-wiki-link"
			>
				Im Wiki ansehen <img class="ink-icon" src="/public/external.svg" alt="" />
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/if}
	</div>
</header>

<style>
	header {
		display: grid;
		grid-template-columns: 36% minmax(0, 1fr);
		gap: clamp(2rem, 5.55vw, 5rem);
		margin-bottom: 2rem;
	}
	.cover,
	section {
		background: var(--surface-overlay);
		border-radius: 0.75rem;
	}
	.cover {
		display: flex;
		align-items: center;
		justify-content: center;
		align-self: start;
		padding: 9.5% 11%;
	}
	.cover :global(.feature-cover) {
		width: 100%;
		filter: drop-shadow(3px 8px 8px #10181d38);
	}
	.cover :global(img) {
		object-fit: contain;
	}
	.category {
		color: var(--link);
		font:
			700 1.125rem/1.4 'Barlow Condensed',
			sans-serif;
		letter-spacing: 0.07em;
		text-transform: uppercase;
	}
	header h1 {
		font-size: clamp(2.125rem, 3.2vw, 2.875rem);
		margin-block: 0.5rem 1.375rem;
	}
	.fact {
		display: grid;
		grid-template-columns: minmax(7rem, 22%) 1fr;
		border-top: 1px solid var(--glass-border);
		padding-block: 0.5rem;
	}
	.fact:last-child {
		border-bottom: 1px solid var(--glass-border);
	}
	dt,
	section p {
		color: var(--text-secondary);
	}
	dd {
		font-weight: 600;
	}
	section {
		padding: 1.375rem 1.5rem;
		margin-block: 1.5rem 1rem;
	}
	section h2 {
		font-size: 1.6875rem;
	}
	section p {
		margin-block: 0.75rem;
	}
	@media (width < 48rem) {
		header {
			grid-template-columns: 1fr;
			gap: 1.375rem;
		}
		.cover {
			padding: 1.35rem;
		}
		.cover :global(.feature-cover) {
			max-width: 10.5rem;
		}
		section {
			padding: 1rem;
		}
	}
</style>
