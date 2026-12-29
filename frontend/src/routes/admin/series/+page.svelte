<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { seriesStatusLabel } from '#lib/collection/series-status.js';
	import {
		deactivateEdition,
		deactivateSeries,
		fetchAllSeries,
		type EditionAdmin,
		type SeriesAdmin
	} from '#lib/api/admin.js';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { errorMessage } from '#lib/errors/index.js';

	let seriesList = $state<SeriesAdmin[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	/** What the open question is about: a series, or one of its further editions. */
	let target = $state<{ series: SeriesAdmin; edition?: EditionAdmin } | null>(null);
	let heading: HTMLHeadingElement;
	const kind = $derived(target?.edition ? 'Auflage' : 'Serie');

	async function loadSeries() {
		loading = true;
		error = null;
		try {
			seriesList = await fetchAllSeries();
		} catch (e) {
			error = errorMessage(e, 'Die Serien konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function deactivate() {
		if (!target) return;
		const { series, edition } = target;
		await (edition ? deactivateEdition(series.slug, edition.key) : deactivateSeries(series.slug));
		await loadSeries();
	}

	async function closeQuestion() {
		target = null;
		await tick();
		// The button that opened the question may have disappeared.
		if (document.activeElement === document.body) heading.focus();
	}

	$effect(() => {
		loadSeries();
	});
</script>

{#snippet activeMark(active: boolean)}
	<span
		class="inline-block w-3 h-3 rounded-full"
		style="background-color: {active ? 'var(--color-success)' : 'var(--text-tertiary)'};"
		role="img"
		aria-label={active ? 'Aktiv' : 'Inaktiv'}
	></span>
{/snippet}

<svelte:head>
	<title>Serien-Verwaltung – LILLY Admin</title>
</svelte:head>

<h1
	bind:this={heading}
	tabindex="-1"
	class="text-2xl font-bold mb-6"
	style="color: var(--text-primary);"
	data-testid="admin-series-title"
>
	Serien-Verwaltung
</h1>

{#if loading}
	<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Serien...</p>
{:else if error}
	<div
		class="p-4 rounded-lg mb-4"
		style="background-color: var(--surface-overlay); color: var(--color-error-foreground);"
		role="alert"
		data-testid="error-message"
	>
		{error}
	</div>
{:else if seriesList.length === 0}
	<p style="color: var(--text-secondary);" data-testid="empty-state">
		Noch keine Serien vorhanden. Starte einen Import, um Serien hinzuzufügen.
	</p>
{:else}
	<div class="overflow-x-auto">
		<table class="w-full text-sm" data-testid="series-table">
			<thead>
				<tr style="border-bottom: 1px solid var(--border-default);">
					<th class="text-left py-3 px-2" style="color: var(--text-secondary);">Name</th>
					<th class="text-left py-3 px-2" style="color: var(--text-secondary);">Status</th>
					<th class="text-center py-3 px-2" style="color: var(--text-secondary);">Hefte</th>
					<th class="text-center py-3 px-2" style="color: var(--text-secondary);">Aktiv</th>
					<th class="text-right py-3 px-2" style="color: var(--text-secondary);">Aktion</th>
				</tr>
			</thead>
			<tbody>
				{#each seriesList as series (series.id)}
					<tr style="border-bottom: 1px solid var(--border-default);" data-testid="series-row">
						<td class="py-3 px-2 font-medium" style="color: var(--text-primary);">
							{series.name}
						</td>
						<td class="py-3 px-2">
							<span
								class="inline-block px-2 py-0.5 rounded text-xs font-medium"
								style="background-color: var(--color-brand-100); color: var(--color-brand-700);"
							>
								{seriesStatusLabel(series.status) ?? series.status}
							</span>
						</td>
						<td class="py-3 px-2 text-center" style="color: var(--text-secondary);">
							{series.total_issues ?? '–'}
						</td>
						<td class="py-3 px-2 text-center">
							{@render activeMark(series.active)}
						</td>
						<td class="py-3 px-2 text-right">
							{#if series.active}
								<button
									onclick={() => (target = { series })}
									class="text-xs px-3 py-1.5 rounded-lg cursor-pointer transition-colors"
									style="background-color: var(--surface-raised); color: var(--text-secondary);"
									data-testid="toggle-active-button"
								>
									Deaktivieren
								</button>
							{:else if series.latest_import_job_id}
								<a
									href={resolve(`admin/import/${series.latest_import_job_id}`)}
									class="text-xs px-3 py-1.5 rounded-lg transition-colors"
									style="background-color: var(--surface-raised); color: var(--color-brand-500);"
									data-testid="review-import-link"
								>
									Import prüfen
								</a>
							{:else}
								<a
									href={resolve('admin/import')}
									class="text-xs px-3 py-1.5 rounded-lg transition-colors"
									style="background-color: var(--surface-raised); color: var(--color-brand-500);"
									data-testid="review-import-link"
								>
									Import starten
								</a>
							{/if}
						</td>
					</tr>
					{#each series.editions.filter((edition) => !edition.is_main) as edition (edition.key)}
						<tr
							style="border-bottom: 1px solid var(--border-default); color: var(--text-secondary);"
							data-testid="edition-row"
						>
							<td class="py-3 pl-6 pr-2">{edition.name}</td>
							<td class="py-3 px-2">Weitere Auflage</td>
							<td class="py-3 px-2 text-center">{edition.issue_count}</td>
							<td class="py-3 px-2 text-center">{@render activeMark(edition.active)}</td>
							<td class="py-3 px-2 text-right">
								{#if edition.active}
									<button
										onclick={() => (target = { series, edition })}
										class="text-xs px-3 py-1.5 rounded-lg cursor-pointer transition-colors"
										style="background-color: var(--surface-raised); color: var(--text-secondary);"
										aria-label="Deaktivieren: {series.name}, {edition.name}"
										data-testid="deactivate-edition-button"
									>
										Deaktivieren
									</button>
								{:else if series.latest_import_job_id}
									<a
										href={resolve(`admin/import/${series.latest_import_job_id}`)}
										class="text-xs px-3 py-1.5 rounded-lg transition-colors"
										style="background-color: var(--surface-raised); color: var(--color-brand-500);"
										aria-label="Import prüfen: {series.name}, {edition.name}"
										data-testid="review-edition-link"
									>
										Import prüfen
									</a>
								{/if}
							</td>
						</tr>
					{/each}
				{/each}
			</tbody>
		</table>
	</div>
{/if}

{#if target}
	<ConfirmDialog
		heading={target.edition
			? `„${target.edition.name}“ von „${target.series.name}“ deaktivieren?`
			: `„${target.series.name}“ deaktivieren?`}
		confirm_label="{kind} deaktivieren"
		onconfirm={deactivate}
		onclose={closeQuestion}
	>
		<p>
			Die {kind} verschwindet für alle Mitglieder aus Sammlung, Suche, Listen und Tausch. Ihre Einträge
			bleiben gespeichert und erscheinen wieder, wenn du die {kind} nach einer Importprüfung erneut veröffentlichst.
		</p>
	</ConfirmDialog>
{/if}
