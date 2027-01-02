<script lang="ts">
	import { issueNumberLabel, numberedEditionLabel } from '#lib/collection/editions.js';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { fetchSharedList, type SharedList } from '#lib/api/list-shares.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import PageNavigation from '#lib/components/navigation/PageNavigation.svelte';
	import { getConditionDefinition } from '#lib/collection/conditions.js';
	import { errorMessage } from '#lib/errors/index.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';

	const PER_PAGE = 60;

	let list = $state.raw<SharedList | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let currentPage = $state(1);
	let latestRequest = 0;

	const token = $derived(page.params.token ?? '');
	const totalPages = $derived(list ? Math.max(1, Math.ceil(list.total / PER_PAGE)) : 1);
	const entryStatus = $derived(list?.list_type === 'wanted' ? 'wanted' : 'duplicate');
	const notFound = $derived(!loading && !error && !list);
	const heading = $derived(
		!list
			? notFound
				? 'Liste nicht gefunden'
				: 'Geteilte Liste'
			: `${list.list_type === 'wanted' ? 'Wunschliste' : 'Tauschliste'}${list.owner ? ` von ${list.owner.display_name}` : ''}`
	);

	$effect(() => {
		list = null;
		void load(token, 1);
	});

	async function load(targetToken: string, targetPage: number) {
		const request = ++latestRequest;
		loading = true;
		error = null;
		try {
			const result = await fetchSharedList(targetToken, targetPage, PER_PAGE);
			if (request !== latestRequest) return;
			if (result && result.data.length === 0 && targetPage > 1) {
				// The owner removed entries while the list was open.
				return await load(targetToken, targetPage - 1);
			}
			list = result;
			currentPage = targetPage;
		} catch (cause) {
			if (request !== latestRequest) return;
			list = null;
			// The next attempt asks for the same page.
			currentPage = targetPage;
			error = errorMessage(cause, 'Die Liste konnte nicht geladen werden.');
		} finally {
			if (request === latestRequest) loading = false;
		}
	}
</script>

<svelte:head>
	<title>{heading} – LILLY</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="entries browse mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
	<p class="kicker guest-only mb-2">Geteilte Liste</p>
	{#if !notFound && !error}
		<h1 class="mb-2 text-2xl font-bold" data-testid="shared-list-heading">{heading}</h1>
	{/if}

	{#if loading && !list}
		<p data-testid="shared-list-loading">Liste wird geladen …</p>
	{:else if error}
		<PageNotice
			heading="Da ist etwas schiefgegangen"
			text={error}
			onretry={() => load(token, currentPage)}
			testid="error-message"
		/>
	{:else if !list}
		<PageNotice
			{heading}
			text="Dieser Link ist ungültig oder die Liste wird nicht mehr geteilt."
			testid="shared-list-not-found"
		/>
	{:else}
		<p class="mb-6 text-sm" style="color: var(--text-secondary);">
			{list.list_type === 'wanted'
				? 'Diese Hefte werden gesucht.'
				: 'Diese Hefte sind doppelt vorhanden und können getauscht werden.'}
			{#if list.owner}
				<a href={resolve(`users/${list.owner.id}`)} class="link">Profil ansehen</a>
			{/if}
		</p>

		{#if list.total === 0}
			<p class="glass-elevated rounded-xl p-8 text-center" data-testid="shared-list-empty">
				Diese Liste ist zurzeit leer.
			</p>
		{:else}
			<ul
				class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
				aria-busy={loading}
				data-testid="shared-list-entries"
			>
				{#each list.data as entry (JSON.stringify( [entry.issue_id, entry.condition_grade, entry.edition_specified] ))}
					<li class="glass-elevated flex gap-4 rounded-lg p-4" data-testid="shared-list-entry">
						<IssueCover
							src={entry.cover_local_path}
							cover_edition={entry.cover_edition}
							issue_number={entry.issue_number}
							issue_number_end={entry.issue_number_end}
							title={entry.title}
							series_name={entry.series_name}
							class="h-36 w-24 shrink-0 rounded"
						/>
						<div class="min-w-0">
							<p class="text-xs" style="color: var(--text-secondary);">
								{entry.series_name} #{issueNumberLabel(entry)}
							</p>
							<h2 class="font-semibold break-words">
								<a href={resolve(`issues/${entry.issue_id}`)} class="link">{entry.title}</a>
							</h2>
							{#if numberedEditionLabel(entry, entryStatus)}
								<p class="mt-2 text-xs break-words">{numberedEditionLabel(entry, entryStatus)}</p>
							{/if}
							{#if entry.condition_grade}
								<p class="mt-1 text-xs">
									Zustand: {entry.condition_grade} – {getConditionDefinition(entry.condition_grade)
										?.label}
								</p>
							{/if}
							{#if entry.copies > 1}
								<p class="mt-1 text-xs">{entry.copies} Exemplare</p>
							{/if}
						</div>
					</li>
				{/each}
			</ul>

			<PageNavigation
				page={currentPage}
				total_pages={totalPages}
				{loading}
				onselect={(target) => load(token, target)}
				testid="shared-list-pagination"
			/>
		{/if}
		<div class="guest-only mt-8 border-t border-(--glass-border) pt-6">
			<p class="mb-4">
				Melde dich bei LILLY an, wenn du mit anderen Mitgliedern tauschen möchtest.
			</p>
			<a class="public-action" href={resolve('login')}>
				Anmelden <img src="/public/arrow-small.svg" alt="" />
			</a>
		</div>
	{/if}
</div>
