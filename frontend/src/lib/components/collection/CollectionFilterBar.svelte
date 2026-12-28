<script lang="ts">
	import type { CollectionQueryParams } from '#lib/api/collection.js';
	import type { Series } from '#lib/api/series.js';
	import { activeEditions } from '#lib/collection/editions.js';
	import {
		CONDITION_GRADES,
		countActiveCollectionFilters,
		normalizeCollectionQuery,
		serializeCollectionQuery
	} from '#lib/utils/collection-query.js';

	type SeriesOption = Pick<Series, 'slug' | 'name' | 'active_editions'>;

	interface Props {
		series_options: SeriesOption[];
		value?: CollectionQueryParams;
		/** `replace` is only given while the same text is typed on, to keep one history entry. */
		onfilterchange: (params: CollectionQueryParams, replace?: boolean) => void;
	}

	let { series_options, value = {}, onfilterchange }: Props = $props();

	let selectedSeries = $state('');
	let selectedEdition = $state('');
	let selectedStatus = $state('');
	let selectedCondition = $state('');
	let selectedSort = $state('issue_number');
	let selectedSortDir = $state('asc');
	let issueNumber = $state('');
	let titleQuery = $state('');
	let authorQuery = $state('');
	let advancedOpen = $state(false);
	type TextField = 'issue_number' | 'title' | 'author';
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	/** The query that this bar reported or took over last. It comes back as `value`. */
	let knownQuery: string | null = null;
	/** The field whose typed text was reported last, without any other change since. */
	let typedField: TextField | null = null;

	const editions = $derived.by(() => {
		const series = series_options.find((option) => option.slug === selectedSeries);
		return series ? activeEditions(series) : [];
	});
	const activeFilterCount = $derived(
		[
			selectedSeries,
			selectedEdition,
			selectedStatus,
			issueNumber,
			selectedCondition,
			titleQuery.trim(),
			authorQuery.trim()
		].filter(Boolean).length
	);
	const hasCustomState = $derived(
		activeFilterCount > 0 || selectedSort !== 'issue_number' || selectedSortDir !== 'asc'
	);
	const conditionDisabled = $derived(selectedStatus === 'missing');

	$effect(() => {
		const query = serializeCollectionQuery(value).toString();
		// The own query lacks what was typed since then, even a trailing space.
		if (query === knownQuery) return;
		cancelPendingSearch();
		knownQuery = query;
		typedField = null;
		showSelections(value);
		issueNumber = value.issue_number ? String(value.issue_number) : '';
		titleQuery = value.title ?? '';
		authorQuery = value.author ?? '';
		if (countActiveCollectionFilters(value) > 0) advancedOpen = true;
	});

	$effect(() => cancelPendingSearch);

	function cancelPendingSearch() {
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = null;
	}

	function showSelections(params: CollectionQueryParams) {
		selectedSeries = params.series_slug ?? '';
		selectedEdition = params.edition ?? '';
		selectedStatus = params.status ?? '';
		selectedCondition = params.condition ?? '';
		selectedSort = params.sort ?? 'issue_number';
		selectedSortDir = params.sort_dir ?? 'asc';
	}

	const STATUS_OPTIONS = [
		{ value: '', label: 'Alle' },
		{ value: 'owned', label: 'Vorhanden' },
		{ value: 'duplicate', label: 'Doppelt' },
		{ value: 'wanted', label: 'Gesucht' },
		{ value: 'missing', label: 'Fehlend' }
	];

	const SORT_OPTIONS = [
		{ value: 'issue_number', label: 'Heftnummer' },
		{ value: 'series', label: 'Serie' },
		{ value: 'condition', label: 'Zustand' },
		{ value: 'title', label: 'Titel' },
		{ value: 'author', label: 'Autor' },
		{ value: 'added', label: 'Hinzugefügt' }
	];

	function currentQuery(): CollectionQueryParams {
		const parsedIssueNumber = Number(issueNumber);
		return normalizeCollectionQuery({
			series_slug: selectedSeries || undefined,
			edition: selectedEdition || undefined,
			status: selectedStatus || undefined,
			issue_number:
				issueNumber && Number.isSafeInteger(parsedIssueNumber) && parsedIssueNumber > 0
					? parsedIssueNumber
					: undefined,
			condition: selectedCondition || undefined,
			title: titleQuery,
			author: authorQuery,
			sort: selectedSort,
			sort_dir: selectedSortDir
		});
	}

	function reportSelection() {
		cancelPendingSearch();
		const params = currentQuery();
		knownQuery = serializeCollectionQuery(params).toString();
		typedField = null;
		// Some choices exclude each other. The text fields keep what was typed.
		showSelections(params);
		onfilterchange(params);
	}

	function reportTyping(field: TextField) {
		cancelPendingSearch();
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			const params = currentQuery();
			const query = serializeCollectionQuery(params).toString();
			if (query === knownQuery) return;
			knownQuery = query;
			const continued = typedField === field;
			typedField = field;
			if (continued) onfilterchange(params, true);
			else onfilterchange(params);
		}, 300);
	}

	function resetAll() {
		showSelections({});
		issueNumber = '';
		titleQuery = '';
		authorQuery = '';
		reportSelection();
	}
</script>

<div class="glass-nav sticky top-14 z-40 px-4 py-3" data-testid="collection-filter-bar">
	<div class="flex flex-wrap gap-3 items-center">
		<label class="sr-only" for="filter-series">Serie</label>
		<select
			id="filter-series"
			bind:value={selectedSeries}
			onchange={() => {
				selectedEdition = '';
				reportSelection();
			}}
			class="rounded-lg px-3 py-1.5 text-sm"
			style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
		>
			<option value="">Alle Serien</option>
			{#each series_options as series (series.slug)}
				<option value={series.slug}>{series.name}</option>
			{/each}
		</select>

		{#if editions.length > 1}
			<label class="sr-only" for="filter-edition">Auflage</label>
			<select
				id="filter-edition"
				bind:value={selectedEdition}
				onchange={reportSelection}
				class="rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="edition-filter"
			>
				<option value="">Alle Auflagen</option>
				{#each editions as edition (edition.key)}
					<option value={edition.key}>{edition.name}</option>
				{/each}
			</select>
		{/if}

		<div class="flex gap-1 overflow-x-auto" role="radiogroup" aria-label="Status-Filter">
			{#each STATUS_OPTIONS as option (option.value)}
				{@const active = selectedStatus === option.value}
				{@const disabled = option.value === 'missing' && !selectedSeries}
				<button
					type="button"
					class="px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
					class:opacity-40={disabled}
					class:cursor-not-allowed={disabled}
					style={active
						? `background: var(--color-brand-500); color: #000;`
						: `background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-secondary);`}
					role="radio"
					aria-checked={active}
					aria-disabled={disabled}
					onclick={() => {
						if (disabled) return;
						selectedStatus = option.value;
						reportSelection();
					}}
					data-testid={`status-filter-${option.value || 'all'}`}
				>
					{option.label}
				</button>
			{/each}
		</div>

		<label class="sr-only" for="filter-sort">Sortierung</label>
		<select
			id="filter-sort"
			bind:value={selectedSort}
			onchange={reportSelection}
			class="rounded-lg px-3 py-1.5 text-sm"
			style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
		>
			{#each SORT_OPTIONS as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>

		<button
			type="button"
			class="px-2 py-1.5 rounded-lg text-xs cursor-pointer"
			style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-secondary);"
			aria-label={selectedSortDir === 'asc'
				? 'Aufsteigend — klicken für Absteigend'
				: 'Absteigend — klicken für Aufsteigend'}
			onclick={() => {
				selectedSortDir = selectedSortDir === 'asc' ? 'desc' : 'asc';
				reportSelection();
			}}
			data-testid="sort-dir-toggle"
		>
			{selectedSortDir === 'asc' ? '↑' : '↓'}
		</button>

		<button
			type="button"
			class="sm:hidden px-3 py-1.5 rounded-lg text-xs cursor-pointer"
			style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-secondary);"
			aria-expanded={advancedOpen}
			aria-controls="collection-metadata-filters"
			onclick={() => (advancedOpen = !advancedOpen)}
			data-testid="advanced-filter-toggle"
		>
			Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
		</button>

		{#if hasCustomState}
			<button
				type="button"
				class="px-3 py-1.5 rounded-lg text-xs cursor-pointer underline"
				style="color: var(--text-secondary);"
				onclick={resetAll}
				data-testid="reset-filters"
			>
				Alle zurücksetzen
			</button>
		{/if}
	</div>

	<div
		id="collection-metadata-filters"
		class:hidden={!advancedOpen}
		class="mt-3 sm:flex grid grid-cols-1 xs:grid-cols-2 gap-3 items-end"
		data-testid="metadata-filters"
	>
		<label class="text-xs" style="color: var(--text-secondary);">
			Heftnummer
			<input
				type="number"
				min="1"
				inputmode="numeric"
				bind:value={issueNumber}
				oninput={() => reportTyping('issue_number')}
				class="block mt-1 w-full sm:w-28 rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="issue-number-filter"
			/>
		</label>

		<label class="text-xs" style="color: var(--text-secondary);">
			Zustand
			<select
				bind:value={selectedCondition}
				onchange={reportSelection}
				disabled={conditionDisabled}
				class="block mt-1 w-full sm:w-32 rounded-lg px-3 py-1.5 text-sm disabled:opacity-40"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="condition-filter"
			>
				<option value="">Alle</option>
				{#each CONDITION_GRADES as grade (grade)}
					<option value={grade}>{grade}</option>
				{/each}
			</select>
		</label>

		<label class="text-xs flex-1" style="color: var(--text-secondary);">
			Titel
			<input
				type="search"
				bind:value={titleQuery}
				oninput={() => reportTyping('title')}
				class="block mt-1 w-full rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="title-filter"
			/>
		</label>

		<label class="text-xs flex-1" style="color: var(--text-secondary);">
			Autor
			<input
				type="search"
				bind:value={authorQuery}
				oninput={() => reportTyping('author')}
				class="block mt-1 w-full rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="author-filter"
			/>
		</label>
	</div>
</div>
