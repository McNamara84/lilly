<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import {
		fetchCollectors,
		type CollectorQuery,
		type CollectorSort,
		type PaginatedCollectors
	} from '#lib/api/community.js';
	import {
		MAX_COLLECTOR_SEARCH_LENGTH,
		parseCollectorQuery,
		serializeCollectorQuery
	} from '#lib/community/collector-query.js';
	import MemberAvatar from '#lib/components/community/MemberAvatar.svelte';
	import PageNavigation from '#lib/components/navigation/PageNavigation.svelte';
	import RatingSummary from '#lib/components/trade/RatingSummary.svelte';
	import { errorMessage } from '#lib/errors/index.js';

	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import DiscoverSeries from '#lib/components/member/DiscoverSeries.svelte';
	const auth = getAuthState();
	const PER_PAGE = 24;

	let collectors = $state.raw<PaginatedCollectors | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let search = $state('');
	let latestRequest = 0;

	const query = $derived(parseCollectorQuery(page.url.searchParams));
	const totalPages = $derived(collectors ? Math.ceil(collectors.total / PER_PAGE) : 1);

	$effect(() => {
		const current = query;
		untrack(() => {
			search = current.q;
			void load(current);
		});
	});

	async function load(target: CollectorQuery) {
		const request = ++latestRequest;
		loading = true;
		error = null;
		try {
			const result = await fetchCollectors(target, PER_PAGE);
			if (request !== latestRequest) return;
			const lastPage = Math.max(1, Math.ceil(result.total / PER_PAGE));
			if (target.page > lastPage) {
				// Members may have made their collection private since the last visit.
				await navigate({ ...target, page: lastPage }, true);
				return;
			}
			collectors = result;
		} catch (cause) {
			if (request !== latestRequest) return;
			collectors = null;
			error = errorMessage(cause, 'Die Sammlungen konnten nicht geladen werden.');
		} finally {
			if (request === latestRequest) loading = false;
		}
	}

	function navigate(target: CollectorQuery, replace = false) {
		const parameters = serializeCollectorQuery(target);
		return goto(parameters ? resolve(`explore?${parameters}`) : resolve('explore'), {
			replace,
			reset: false
		});
	}

	function submitSearch(event: SubmitEvent) {
		event.preventDefault();
		void navigate({ ...query, q: search.trim(), page: 1 });
	}

	function changeSort(event: Event & { currentTarget: HTMLSelectElement }) {
		void navigate({ ...query, sort: event.currentTarget.value as CollectorSort, page: 1 });
	}
</script>

<svelte:head>
	<title>Öffentliche Sammlungen – LILLY</title>
</svelte:head>

{#if auth.isAuthenticated}
	<DiscoverSeries />
	<h2>Öffentliche Sammlungen</h2>
{:else}
	<h1 class="text-2xl font-bold">Öffentliche Sammlungen</h1>
{/if}
<p class="mt-2 mb-6 text-sm" style="color: var(--text-secondary);">
	Hier erscheinen Mitglieder, die ihr Profil und ihre Sammlung öffentlich gestellt haben.
</p>

<div class="search-row mb-6 flex flex-wrap items-end gap-4">
	<form class="flex flex-wrap items-end gap-2" role="search" onsubmit={submitSearch}>
		<div>
			<label for="collector-search" class="mb-1 block text-sm font-medium">Name</label>
			<input
				id="collector-search"
				placeholder="Name eingeben"
				type="search"
				bind:value={search}
				maxlength={MAX_COLLECTOR_SEARCH_LENGTH}
				class="input search-name"
				data-testid="collector-search"
			/>
		</div>
		<button
			type="submit"
			class="cursor-pointer rounded-lg px-4 py-2 font-semibold"
			style="background: var(--color-brand-500); color: #000;"
		>
			Suchen <img class="guest-only" src="/public/arrow-small.svg" alt="" />
		</button>
		{#if query.q}
			<button
				class="link min-h-11"
				type="button"
				onclick={() => navigate({ ...query, q: '', page: 1 })}
			>
				Suche löschen
			</button>
		{/if}
	</form>
	<div>
		<label for="collector-sort" class="mb-1 block text-sm font-medium">Sortierung</label>
		<select
			id="collector-sort"
			value={query.sort}
			onchange={changeSort}
			class="input"
			data-testid="collector-sort"
		>
			<option value="collection_size">Größte Sammlung zuerst</option>
			<option value="display_name">Name</option>
		</select>
	</div>
</div>

{#if error}
	<p role="alert" style="color: var(--color-error-foreground);">{error}</p>
	<button type="button" class="mt-3 cursor-pointer text-sm underline" onclick={() => load(query)}>
		Erneut versuchen
	</button>
{:else if !collectors}
	<p data-testid="collectors-loading">Sammlungen werden geladen …</p>
{:else if collectors.total === 0}
	<div class="empty glass-elevated rounded-xl p-8 text-center" data-testid="collectors-empty">
		<img class="guest-only ink-icon mb-3 mx-auto" src="/public/members.svg" alt="" />
		<h2 class="guest-only mb-2">
			{query.q ? 'Keine Treffer' : 'Noch keine öffentlichen Sammlungen'}
		</h2>
		<p>
			{query.q
				? 'Kein Mitglied mit öffentlicher Sammlung passt zu dieser Suche.'
				: 'Zurzeit hat kein Mitglied Profil und Sammlung öffentlich gestellt.'}
		</p>
		<a class="guest-only public-link mt-3" href={resolve('explore/example')}>
			Beispielsammlung ansehen<img class="ink-icon" src="/public/more.svg" alt="" />
		</a>
	</div>
{:else}
	<ul
		class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
		aria-busy={loading}
		data-testid="collector-list"
	>
		{#each collectors.data as collector (collector.id)}
			<li class="glass-elevated rounded-lg p-4" data-testid="collector-card">
				<div class="flex items-center gap-3">
					<MemberAvatar name={collector.display_name} src={collector.avatar_url} />
					<div class="min-w-0">
						<h2 class="font-semibold break-words">
							<a href={resolve(`users/${collector.id}`)} class="hover:underline">
								{collector.display_name}
							</a>
						</h2>
						{#if collector.location}
							<p class="text-xs break-words" style="color: var(--text-secondary);">
								{collector.location}
							</p>
						{/if}
					</div>
				</div>
				<p class="mt-3 text-sm">
					{collector.issue_count === 0
						? 'Noch keine Hefte'
						: collector.issue_count === 1
							? '1 Heft'
							: `${collector.issue_count.toLocaleString('de-DE')} verschiedene Hefte`}
				</p>
				<div class="mt-1"><RatingSummary summary={collector.rating_summary} /></div>
				<a
					href={resolve(`users/${collector.id}/collection`)}
					class="link mt-3 inline-block text-sm"
					aria-label="Sammlung ansehen: {collector.display_name}"
				>
					Sammlung ansehen
				</a>
			</li>
		{/each}
	</ul>
	<PageNavigation
		page={query.page}
		total_pages={totalPages}
		{loading}
		onselect={(target) => navigate({ ...query, page: target })}
		testid="collector-pagination"
	/>
{/if}
