<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { fetchSharedList, type SharedList } from '#lib/api/list-shares.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import { getConditionDefinition } from '#lib/collection/conditions.js';

	const PER_PAGE = 60;

	let list = $state.raw<SharedList | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let currentPage = $state(1);
	let latestRequest = 0;

	const token = $derived(page.params.token ?? '');
	const totalPages = $derived(list ? Math.max(1, Math.ceil(list.total / PER_PAGE)) : 1);
	const heading = $derived(
		!list
			? 'Geteilte Liste'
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
			error = cause instanceof Error ? cause.message : 'Liste konnte nicht geladen werden.';
		} finally {
			if (request === latestRequest) loading = false;
		}
	}
</script>

<svelte:head>
	<title>{heading} – LILLY</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
	<h1 class="mb-2 text-2xl font-bold" data-testid="shared-list-heading">{heading}</h1>

	{#if loading && !list}
		<p data-testid="shared-list-loading">Liste wird geladen …</p>
	{:else if error}
		<p role="alert" style="color: var(--color-error-foreground);">{error}</p>
		<button
			type="button"
			class="mt-3 cursor-pointer text-sm underline"
			onclick={() => load(token, currentPage)}
		>
			Erneut versuchen
		</button>
	{:else if !list}
		<section class="glass-elevated rounded-lg p-8 text-center" data-testid="shared-list-not-found">
			<h2 class="text-xl font-semibold">Liste nicht gefunden</h2>
			<p class="mt-2 text-sm" style="color: var(--text-secondary);">
				Dieser Link ist ungültig oder die Liste wird nicht mehr geteilt.
			</p>
		</section>
	{:else}
		<p class="mb-6 text-sm" style="color: var(--text-secondary);">
			{list.list_type === 'wanted'
				? 'Diese Hefte werden gesucht.'
				: 'Diese Hefte sind doppelt vorhanden und können getauscht werden.'}
			{#if list.owner}
				<a href={resolve(`users/${list.owner.id}`)} class="underline">Profil ansehen</a>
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
				{#each list.data as entry (JSON.stringify( [entry.issue_id, entry.condition_grade, entry.edition_label] ))}
					<li class="glass-elevated flex gap-4 rounded-lg p-4" data-testid="shared-list-entry">
						<IssueCover
							src={entry.cover_local_path}
							issue_number={entry.issue_number}
							title={entry.title}
							series_name={entry.series_name}
							class="h-36 w-24 shrink-0 rounded"
						/>
						<div class="min-w-0">
							<p class="text-xs" style="color: var(--text-secondary);">
								{entry.series_name} #{entry.issue_number}
							</p>
							<h2 class="font-semibold break-words">{entry.title}</h2>
							{#if entry.edition_label}
								<p class="mt-2 text-xs break-words">Edition: {entry.edition_label}</p>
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

			{#if totalPages > 1}
				<nav
					class="mt-8 flex items-center justify-center gap-4 text-sm"
					aria-label="Seiten-Navigation"
					data-testid="shared-list-pagination"
				>
					<button
						type="button"
						class="cursor-pointer underline disabled:cursor-default disabled:no-underline disabled:opacity-50"
						disabled={loading || currentPage <= 1}
						onclick={() => load(token, currentPage - 1)}
					>
						Zurück
					</button>
					<span>Seite {currentPage} von {totalPages}</span>
					<button
						type="button"
						class="cursor-pointer underline disabled:cursor-default disabled:no-underline disabled:opacity-50"
						disabled={loading || currentPage >= totalPages}
						onclick={() => load(token, currentPage + 1)}
					>
						Weiter
					</button>
				</nav>
			{/if}
		{/if}
	{/if}
</div>
