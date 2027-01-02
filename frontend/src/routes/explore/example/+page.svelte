<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { fetchSeries, fetchSeriesIssues, type Issue } from '#lib/api/series.js';
	import { featured, featuredSeries } from '#lib/components/public/featured.svelte.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import { getAuthState } from '#lib/stores/auth.svelte.js';

	const auth = getAuthState();
	const view = $derived(page.url.searchParams.get('view'));
	const trade = $derived(view === 'trade');
	const profile = $derived(view !== 'collection' && !trade);
	const heading = $derived(
		profile ? 'Monika liest' : trade ? 'Monikas Tauschliste' : 'Monikas Sammlung'
	);
	// This illustration is deliberately separate from real profiles, searches and trade offers.
	let shelves = $state.raw<{ name: string; slug: string; issues: Issue[]; duplicate: number }[]>(
		[]
	);
	let failed = $state(false);
	async function loadExample() {
		failed = false;
		try {
			const catalogue = featuredSeries(await fetchSeries());
			if (catalogue.length !== featured.length) {
				failed = true;
				return;
			}
			const result = await Promise.all(
				catalogue.map(async ({ series: { slug }, name }, index) => {
					const { data } = await fetchSeriesIssues(slug, 1, 3);
					return { slug, name, issues: data.slice(0, 3), duplicate: index === 0 ? 2 : 1 };
				})
			);
			if (
				result.some(
					(shelf) => ![1, 2, 3].every((n) => shelf.issues.some((issue) => issue.issue_number === n))
				)
			)
				failed = true;
			else shelves = result;
		} catch {
			failed = true;
		}
	}
	$effect(() => {
		void loadExample();
	});
</script>

<svelte:head><title>{heading} – Beispiel – LILLY</title></svelte:head>
<div class={{ guest: auth.isAuthenticated }}>
	<a class="public-link" href={profile ? resolve('explore') : resolve('explore/example')}>
		<img class="ink-icon" src="/public/back.svg" alt="" />{profile
			? 'Alle Sammlungen'
			: 'Zum Beispielprofil'}
	</a>
	<div class="identity">
		{#if profile}<span aria-hidden="true">ML</span>{/if}
		<div>
			<p class="kicker">
				{profile ? 'Beispielprofil' : trade ? 'Geteilte Liste · Beispiel' : 'Beispielsammlung'}
			</p>
			<h1>{heading}</h1>
			{#if profile}<p>Bremen</p>{/if}
		</div>
	</div>
	<p>
		Monika ist eine fiktive Sammlerin. An ihren Heften siehst du, wie eine öffentliche Sammlung und
		eine Tauschliste aussehen.
	</p>
	{#if failed}
		<p class="mt-6" role="status">Die Hefte für das Beispiel sind gerade nicht verfügbar.</p>
		<button class="public-link" type="button" onclick={loadExample}>Erneut versuchen</button>
	{:else if !shelves.length}
		<p class="mt-6" role="status">Beispiel wird geladen …</p>
	{:else}
		{#if profile}<h2>Monikas Sammlung</h2>{/if}
		<p class="mt-2">
			{trade
				? 'Diese beiden Hefte hat Monika doppelt.'
				: '8 Exemplare aus zwei Hauptserien, darunter zwei doppelte Hefte.'}
		</p>
		<div class={['shelves', { profile, trade }]}>
			{#each shelves as shelf (shelf.slug)}
				{#if profile}
					<a class="row" href={resolve('explore/example?view=collection')}>
						<div class="stack">
							{#each shelf.issues as issue (issue.id)}
								{@render cover(issue, shelf.name)}
							{/each}
						</div>
						<div>
							<h3>{shelf.name}</h3>
							<p class="mt-2">4 Exemplare</p>
						</div>
					</a>
				{:else}
					{#each shelf.issues as issue (issue.id)}
						{#if !trade || issue.issue_number === shelf.duplicate}
							<a class={{ row: trade }} href={resolve(`issues/${issue.id}`)}>
								{@render cover(issue, shelf.name)}
								<div class="label">
									<p>{shelf.name} · Nr. {issue.issue_number}</p>
									<h2>{issue.title}</h2>
									{#if trade}<span class="public-link">
											Heft ansehen <img class="ink-icon" src="/public/more.svg" alt="" />
										</span>
									{:else if issue.issue_number === shelf.duplicate}<strong>2 Exemplare</strong>{/if}
								</div>
							</a>
						{/if}
					{/each}
				{/if}
			{/each}
		</div>
		<div class="flex flex-wrap gap-4">
			{#if profile || trade}<a
					class="public-action"
					href={resolve('explore/example?view=collection')}
				>
					Sammlung ansehen<img src="/public/arrow-small.svg" alt="" />
				</a>{/if}
			{#if !trade}<a
					class="public-action outline-action"
					href={resolve('explore/example?view=trade')}
				>
					Tauschliste ansehen
				</a>{/if}
			{#if !profile}<a class="public-link" href={resolve('explore')}>
					Weitere Sammlungen entdecken
				</a>{/if}
		</div>
	{/if}
</div>

{#snippet cover(issue: Issue, name: string)}
	<IssueCover
		src={issue.cover_local_path}
		cover_edition={issue.cover_edition}
		series_name={name}
		issue_number={issue.issue_number}
		title={issue.title}
		class="example-cover rounded-sm aspect-[2/3]"
	/>
{/snippet}

<style>
	.identity,
	.row,
	.stack {
		display: flex;
		align-items: center;
	}
	.identity {
		gap: 1.5rem;
		margin-block: 1.5rem 1rem;
	}
	.identity span {
		width: 5.5rem;
		aspect-ratio: 1;
		display: grid;
		place-items: center;
		flex: none;
		border-radius: 50%;
		background: var(--night);
		color: var(--gold);
		font: 700 2rem var(--serif);
	}
	h1 {
		margin-block: 0.45rem;
	}
	h2 {
		margin-top: 1.5rem;
	}
	.shelves {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 1.5rem;
		margin-block: 1.5rem 2rem;
	}
	.shelves.profile,
	.shelves.trade {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.row {
		padding: 1.5rem;
		border-radius: 0.75rem;
		gap: 1.5rem;
		background: var(--paper);
	}
	.shelves :global(.example-cover) {
		object-fit: contain;
		filter: drop-shadow(2px 3px 4px #18232a33);
		width: 100%;
	}
	.stack {
		flex-shrink: 0;
	}
	.stack :global(.example-cover) {
		width: 4.75rem;
		margin-left: -1.375rem;
	}
	.stack :global(.example-cover:first-child) {
		margin-left: 0;
	}
	.trade :global(.example-cover) {
		width: 23%;
	}
	.label {
		margin-top: 0.75rem;
		font-size: 1rem;
	}
	.label h2 {
		font-size: 1.375rem;
		margin: 0.25rem 0;
	}
	.shelves a:hover :is(h2, h3) {
		text-decoration: underline;
	}
	@media (width < 64rem) {
		.shelves {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.shelves.profile,
		.shelves.trade {
			grid-template-columns: 1fr;
		}
	}
	@media (width < 42rem) {
		.shelves {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 1rem;
		}
		.row {
			gap: 1rem;
			padding: 1rem;
		}
		.identity span {
			width: 4rem;
			font-size: 1.5rem;
		}
		.stack :global(.example-cover) {
			width: 4.25rem;
		}
		.trade :global(.example-cover) {
			width: 32%;
		}
		.profile .row {
			flex-direction: column;
			align-items: start;
		}
		.label h2 {
			font-size: 1.1875rem;
		}
	}
</style>
