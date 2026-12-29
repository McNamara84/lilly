<script lang="ts">
	import { tick } from 'svelte';
	import type { CollectionQueryParams } from '#lib/api/collection.js';
	import type { Series } from '#lib/api/series.js';
	import { activeEditions } from '#lib/collection/editions.js';
	import {
		CONDITION_GRADES,
		normalizeCollectionQuery,
		serializeCollectionQuery
	} from '#lib/utils/collection-query.js';
	import { radioGroupKeys } from '#lib/utils/radio-group.js';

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
	/** Only matters without room for all filters, see the variant `roomy` in app.css. */
	let detailsOpen = $state(false);
	let detailsToggle = $state<HTMLButtonElement>();
	let detailsPanel = $state<HTMLElement>();
	let bar = $state<HTMLElement>();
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
	const detailedFilterCount = $derived(
		[selectedEdition, issueNumber, selectedCondition, titleQuery.trim(), authorQuery.trim()].filter(
			Boolean
		).length
	);
	const hasCustomState = $derived(
		detailedFilterCount > 0 ||
			selectedSeries !== '' ||
			selectedStatus !== '' ||
			selectedSort !== 'issue_number' ||
			selectedSortDir !== 'asc'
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

	async function toggleDetails() {
		detailsOpen = !detailsOpen;
		if (!detailsOpen) return;
		await tick();
		// Moves the bar to the top, where the panel fits between it and the bottom navigation.
		detailsPanel?.scrollIntoView({ block: 'nearest' });
	}

	function closeDetails() {
		detailsOpen = false;
		detailsToggle?.focus();
	}

	function closeDetailsOnEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !detailsOpen) return;
		// Safari does not focus the button that opened the filters, so the page gets the key.
		const { target } = event;
		if (target !== document.body && !(target instanceof Node && bar?.contains(target))) return;
		// Browsers would also empty a search field.
		event.preventDefault();
		closeDetails();
	}

	function resetAll() {
		showSelections({});
		issueNumber = '';
		titleQuery = '';
		authorQuery = '';
		reportSelection();
	}
</script>

<svelte:window onkeydown={closeDetailsOnEscape} />

<div
	bind:this={bar}
	class={[
		'glass-nav sticky top-14 flex flex-col gap-2 px-4 py-3 sm:px-6 lg:px-8 roomy:flex-row roomy:flex-wrap roomy:gap-3',
		// The panel covers the floating synchronisation status, but not the header or a dialog.
		detailsOpen ? 'z-45' : 'z-40'
	]}
	data-testid="collection-filter-bar"
>
	<div class="flex min-w-0 gap-2">
		<label class="sr-only" for="filter-series">Serie</label>
		<select
			id="filter-series"
			bind:value={selectedSeries}
			onchange={() => {
				selectedEdition = '';
				reportSelection();
			}}
			class="min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm"
			style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
		>
			<option value="">Alle Serien</option>
			{#each series_options as series (series.slug)}
				<option value={series.slug}>{series.name}</option>
			{/each}
		</select>

		<button
			type="button"
			bind:this={detailsToggle}
			class="roomy:hidden shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-sm"
			style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
			aria-expanded={detailsOpen}
			aria-controls="collection-metadata-filters"
			onclick={toggleDetails}
			data-testid="advanced-filter-toggle"
		>
			Filter{detailedFilterCount > 0 ? ` (${detailedFilterCount})` : ''}
		</button>
	</div>

	<div
		class="flex items-center gap-1 overflow-x-auto"
		role="radiogroup"
		aria-label="Status-Filter"
		{@attach radioGroupKeys}
	>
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
				tabindex={active ? 0 : -1}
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

	<!-- Without enough room, the panel covers the list instead of pushing it down. -->
	<div
		id="collection-metadata-filters"
		bind:this={detailsPanel}
		class={[
			detailsOpen ? 'grid' : 'hidden',
			'absolute inset-x-0 top-full grid-cols-2 items-end gap-3 overflow-y-auto overscroll-contain border-b border-(--glass-border) bg-(--surface-raised) px-4 py-4 text-xs shadow-xl sm:grid-cols-4 sm:px-6',
			// The header, the two lines of the bar, and the bottom navigation stay visible.
			'max-h-[calc(100dvh-11rem-var(--bottom-nav-space))]',
			'roomy:static roomy:flex roomy:max-h-none roomy:w-full roomy:flex-wrap roomy:overflow-visible roomy:border-0 roomy:bg-transparent roomy:p-0 roomy:shadow-none'
		]}
		style="color: var(--text-secondary);"
		data-testid="metadata-filters"
	>
		{#if editions.length > 1}
			<div class="col-span-2">
				<label for="filter-edition">Auflage</label>
				<select
					id="filter-edition"
					bind:value={selectedEdition}
					onchange={reportSelection}
					class="mt-1 block w-full rounded-lg px-3 py-1.5 text-sm roomy:w-auto"
					style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
					data-testid="edition-filter"
				>
					<option value="">Alle Auflagen</option>
					{#each editions as edition (edition.key)}
						<option value={edition.key}>{edition.name}</option>
					{/each}
				</select>
			</div>
		{/if}

		<div class="col-span-2">
			<label for="filter-sort">Sortierung</label>
			<div class="mt-1 flex gap-1">
				<select
					id="filter-sort"
					bind:value={selectedSort}
					onchange={reportSelection}
					class="min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm"
					style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				>
					{#each SORT_OPTIONS as option (option.value)}
						<option value={option.value}>{option.label}</option>
					{/each}
				</select>

				<button
					type="button"
					class="cursor-pointer rounded-lg px-3 py-1.5"
					style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-secondary);"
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
			</div>
		</div>

		<label>
			Heftnummer
			<input
				type="number"
				min="1"
				inputmode="numeric"
				bind:value={issueNumber}
				oninput={() => reportTyping('issue_number')}
				class="mt-1 block w-full rounded-lg px-3 py-1.5 text-sm roomy:w-28"
				style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				data-testid="issue-number-filter"
			/>
		</label>

		<label>
			Zustand
			<select
				bind:value={selectedCondition}
				onchange={reportSelection}
				disabled={conditionDisabled}
				class="mt-1 block w-full rounded-lg px-3 py-1.5 text-sm disabled:opacity-40 roomy:w-32"
				style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				data-testid="condition-filter"
			>
				<option value="">Alle</option>
				{#each CONDITION_GRADES as grade (grade)}
					<option value={grade}>{grade}</option>
				{/each}
			</select>
		</label>

		<label class="col-span-2 roomy:min-w-32 roomy:flex-1">
			Titel
			<input
				type="search"
				bind:value={titleQuery}
				oninput={() => reportTyping('title')}
				class="mt-1 block w-full rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				data-testid="title-filter"
			/>
		</label>

		<label class="col-span-2 roomy:min-w-32 roomy:flex-1">
			Autor
			<input
				type="search"
				bind:value={authorQuery}
				oninput={() => reportTyping('author')}
				class="mt-1 block w-full rounded-lg px-3 py-1.5 text-sm"
				style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				data-testid="author-filter"
			/>
		</label>

		{#if hasCustomState}
			<button
				type="button"
				class="cursor-pointer rounded-lg px-3 py-1.5 underline"
				onclick={resetAll}
				data-testid="reset-filters"
			>
				Alle zurücksetzen
			</button>
		{/if}

		<button
			type="button"
			class="roomy:hidden -col-end-1 cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold"
			style="background: var(--color-brand-500); color: #000;"
			onclick={closeDetails}
			data-testid="close-filters"
		>
			Ergebnisse anzeigen
		</button>
	</div>
</div>
