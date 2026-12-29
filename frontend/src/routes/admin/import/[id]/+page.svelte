<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		activateImport,
		activateImportEdition,
		cancelImport,
		fetchImportErrors,
		fetchImportJob,
		fetchImportReviewItems,
		fetchImportReviewSummary,
		retryImport,
		type CoverStatus,
		type ImportJob,
		type ImportJobError,
		type ImportReviewSummary,
		type ReviewItem,
		type ReviewOutcome,
		type ReviewSeverity
	} from '#lib/api/admin.js';
	import { issueNumberLabel, MAIN_EDITION_KEY } from '#lib/collection/editions.js';
	import ReleaseCard from '#lib/components/admin/ReleaseCard.svelte';
	import TechnicalDetails from '#lib/components/admin/TechnicalDetails.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	let job = $state<ImportJob | null>(null);
	let reviewSummary = $state<ImportReviewSummary | null>(null);
	let reviewItems = $state<ReviewItem[]>([]);
	let reviewTotal = $state(0);
	let reviewPage = $state(1);
	let query = $state('');
	let editionFilter = $state('');
	let outcomeFilter = $state<ReviewOutcome | ''>('');
	let severityFilter = $state<ReviewSeverity | ''>('');
	let coverFilter = $state<CoverStatus | ''>('');
	let sampleOnly = $state(false);
	let jobErrors = $state<ImportJobError[]>([]);
	let jobErrorsTotal = $state(0);
	let jobErrorsPage = $state(1);
	let loading = $state(true);
	let reviewLoading = $state(false);
	let error = $state<string | null>(null);
	let actionPending = $state(false);
	let polling = false;
	let pollTimeout: ReturnType<typeof setTimeout> | null = null;

	const jobId = $derived(Number(page.params.id));
	const invalidJobId = $derived(!Number.isFinite(jobId) || jobId < 1);
	const hasFurtherEditions = $derived((reviewSummary?.editions.length ?? 0) > 0);

	function isTerminal(status: ImportJob['status']): boolean {
		return !['pending', 'running'].includes(status);
	}

	function canRetry(status: ImportJob['status']): boolean {
		return ['failed', 'cancelled', 'interrupted'].includes(status);
	}

	function formatDate(date: string | undefined | null): string {
		return date ? parseApiTimestamp(date).toLocaleString('de-DE') : '–';
	}

	function cancellationAuditText(currentJob: ImportJob): string {
		const auditText = `Abbruch angefordert am ${formatDate(currentJob.cancel_requested_at)}`;
		return currentJob.cancel_requested_by
			? `${auditText} von Admin #${currentJob.cancel_requested_by}`
			: auditText;
	}

	function processedCount(currentJob: ImportJob): number {
		return currentJob.imported_issues + (currentJob.skipped_issues ?? 0) + currentJob.failed_issues;
	}

	function progressPercent(currentJob: ImportJob): number {
		if (currentJob.total_issues === 0) return 0;
		return Math.round((processedCount(currentJob) / currentJob.total_issues) * 100);
	}

	async function loadJob() {
		if (invalidJobId) {
			error = 'Diesen Import gibt es nicht.';
			loading = false;
			return;
		}
		try {
			job = await fetchImportJob(jobId);
			if (isTerminal(job.status)) {
				stopPolling();
				const tasks: Promise<void>[] = [loadErrors()];
				if (job.status === 'completed' || job.status === 'completed_with_errors') {
					tasks.push(loadReview(true));
				}
				await Promise.all(tasks);
			}
		} catch (caught) {
			error = errorMessage(caught, 'Der Import konnte nicht geladen werden.');
			stopPolling();
		} finally {
			loading = false;
		}
	}

	async function loadErrors() {
		try {
			const result = await fetchImportErrors(jobId, jobErrorsPage);
			jobErrors = result.data;
			jobErrorsTotal = result.total;
		} catch (caught) {
			error = errorMessage(caught, 'Die Fehlerliste konnte nicht geladen werden.');
		}
	}

	async function loadReview(includeSummary = false) {
		reviewLoading = true;
		try {
			const [items, summary] = await Promise.all([
				fetchImportReviewItems(jobId, {
					page: reviewPage,
					query,
					edition: editionFilter,
					outcome: outcomeFilter,
					severity: severityFilter,
					coverStatus: coverFilter,
					sample: sampleOnly
				}),
				includeSummary || reviewSummary === null
					? fetchImportReviewSummary(jobId)
					: Promise.resolve(reviewSummary)
			]);
			reviewItems = items.items;
			reviewTotal = items.total;
			reviewSummary = summary;
		} catch (caught) {
			error = errorMessage(caught, 'Die Prüfergebnisse konnten nicht geladen werden.');
		} finally {
			reviewLoading = false;
		}
	}

	async function applyReviewFilters() {
		reviewPage = 1;
		await loadReview();
	}

	async function changeReviewPage(nextPage: number) {
		reviewPage = nextPage;
		await loadReview();
	}

	async function changeErrorsPage(nextPage: number) {
		jobErrorsPage = nextPage;
		await loadErrors();
	}

	/** Publishes the series with its main edition, or one of its further editions. */
	async function release(
		currentSummary: ImportReviewSummary,
		editionKey: string,
		acknowledgeWarnings: boolean
	) {
		actionPending = true;
		error = null;
		try {
			const response =
				editionKey === MAIN_EDITION_KEY
					? await activateImport(jobId, acknowledgeWarnings)
					: await activateImportEdition(jobId, editionKey, acknowledgeWarnings);
			if (!response.active) return;
			// Further editions can only be released once the series is published.
			reviewSummary =
				currentSummary.editions.length > 0
					? await fetchImportReviewSummary(jobId)
					: { ...currentSummary, series_active: true };
		} catch (caught) {
			error = errorMessage(caught, 'Die Freigabe hat nicht geklappt.');
		} finally {
			actionPending = false;
		}
	}

	async function handleCancel(currentJob: ImportJob) {
		actionPending = true;
		error = null;
		try {
			job = await cancelImport(currentJob.id);
		} catch (caught) {
			error = errorMessage(caught, 'Der Abbruch konnte nicht angefordert werden.');
		} finally {
			actionPending = false;
		}
	}

	async function handleRetry(currentJob: ImportJob) {
		actionPending = true;
		error = null;
		try {
			const retry = await retryImport(currentJob.id);
			await goto(resolve(`admin/import/${retry.id}`));
		} catch (caught) {
			error = errorMessage(caught, 'Der Import konnte nicht erneut gestartet werden.');
		} finally {
			actionPending = false;
		}
	}

	function startPolling() {
		polling = true;
		scheduleNextPoll();
	}

	function scheduleNextPoll() {
		if (!polling) return;
		pollTimeout = setTimeout(async () => {
			await loadJob();
			scheduleNextPoll();
		}, 3000);
	}

	function stopPolling() {
		polling = false;
		if (pollTimeout) clearTimeout(pollTimeout);
		pollTimeout = null;
	}

	function resetPageState() {
		stopPolling();
		job = null;
		reviewSummary = null;
		reviewItems = [];
		reviewTotal = 0;
		reviewPage = 1;
		query = '';
		editionFilter = '';
		outcomeFilter = '';
		severityFilter = '';
		coverFilter = '';
		sampleOnly = false;
		jobErrors = [];
		jobErrorsTotal = 0;
		jobErrorsPage = 1;
		loading = true;
		error = null;
		actionPending = false;
	}

	/** Equal numbers exist in every edition, so an issue number alone is not enough. */
	function errorSubject(item: ImportJobError): string {
		const isMain = item.edition_key === MAIN_EDITION_KEY;
		if (item.issue_number === null) return isMain ? 'Lauf' : item.edition_name;
		const issue = `Heft #${item.issue_number}`;
		return isMain && !hasFurtherEditions ? issue : `${item.edition_name}, ${issue}`;
	}

	function failureText(status: ImportJob['status']): string {
		switch (status) {
			case 'completed_with_errors':
				return 'Der Import hatte Fehler.';
			case 'interrupted':
				return 'Der Import wurde unterbrochen.';
			case 'cancelled':
				return 'Der Import wurde abgebrochen.';
			default:
				return 'Der Import ist fehlgeschlagen.';
		}
	}

	function coverLabel(status: CoverStatus): string {
		return {
			imported: 'Importiert',
			reused: 'Vorhanden',
			missing_at_source: 'Nicht in Quelle',
			not_permitted: 'Nicht erlaubt',
			fetch_failed: 'Abruf fehlgeschlagen',
			invalid: 'Ungültig',
			storage_failed: 'Speichern fehlgeschlagen',
			not_checked: 'Nicht geprüft'
		}[status];
	}

	$effect(() => {
		const currentJobId = jobId;
		resetPageState();
		loadJob();
		if (!Number.isFinite(currentJobId) || currentJobId < 1) return;
		startPolling();
		return () => stopPolling();
	});
</script>

<svelte:head>
	<title>Import #{jobId} – LILLY Admin</title>
</svelte:head>

<a
	href={resolve('admin/import')}
	class="text-sm mb-4 inline-block"
	style="color: var(--color-brand-500);"
	data-testid="back-link"
>
	← Zurück zur Import-Übersicht
</a>

{#if loading}
	<p style="color: var(--text-secondary);" data-testid="loading-indicator">
		Lade Import-Details...
	</p>
{:else if error}
	<div
		class="p-4 rounded-lg mb-4"
		style="background-color: var(--surface-overlay); color: var(--color-error-foreground);"
		role="alert"
		data-testid="error-message"
	>
		{error}
	</div>
{:else if job}
	<h1
		class="text-2xl font-bold mb-2"
		style="color: var(--text-primary);"
		data-testid="import-title"
	>
		Import #{job.id}
	</h1>

	<p class="text-sm mb-6" style="color: var(--text-secondary);">
		Adapter: {job.adapter_name}
		{#if job.source_key}· Quelle: {job.source_key}{/if}
		· {job.trigger_type === 'scheduled' ? 'Automatischer Lauf' : 'Manueller Lauf'}
		{#if job.retry_of_job_id}· Wiederholung von #{job.retry_of_job_id}{/if}
		· Zuletzt aktualisiert: {formatDate(job.updated_at)}
	</p>

	<section class="glass-elevated p-6 rounded-lg mb-6" data-testid="progress-section">
		<div class="flex items-center justify-between mb-4 gap-4">
			<span class="text-sm font-medium" style="color: var(--text-primary);">
				Status: <span data-testid="job-status">{job.status}</span>
			</span>
			<span class="text-sm" style="color: var(--text-secondary);" data-testid="progress-count">
				{processedCount(job)} / {job.total_issues} bearbeitet ({job.created_issues ?? 0} neu,
				{job.updated_issues ?? 0} geändert, {job.unchanged_issues ?? 0} unverändert,
				{job.skipped_issues ?? 0} übersprungen, {job.failed_issues} fehlgeschlagen)
			</span>
		</div>
		<div
			class="w-full h-3 rounded-full overflow-hidden"
			style="background-color: var(--surface-base);"
			role="progressbar"
			aria-valuenow={processedCount(job)}
			aria-valuemin={0}
			aria-valuemax={job.total_issues}
			aria-label="Import-Fortschritt"
			data-testid="progress-bar"
		>
			<div
				class="h-full rounded-full transition-all duration-300"
				style="width: {progressPercent(job)}%; background-color: var(--color-brand-500);"
			></div>
		</div>
		{#if job.error_message}
			<div class="mt-3 space-y-1 text-sm">
				<p style="color: var(--color-error-foreground);">{failureText(job.status)}</p>
				<p style="color: var(--text-secondary);">
					<TechnicalDetails text={job.error_message} testid="error-detail" />
				</p>
			</div>
		{/if}
		<div class="mt-4 flex gap-3">
			{#if job.status === 'pending' || job.status === 'running'}
				<button
					onclick={() => handleCancel(job!)}
					disabled={actionPending || job.cancel_requested_at != null}
					class="px-4 py-2 rounded-lg border text-sm font-medium disabled:opacity-50"
					style="border-color: var(--color-error-foreground); color: var(--color-error-foreground);"
					data-testid="cancel-import-button"
				>
					{job.cancel_requested_at ? 'Abbruch angefordert' : 'Import abbrechen'}
				</button>
			{:else if canRetry(job.status)}
				<button
					onclick={() => handleRetry(job!)}
					disabled={actionPending}
					class="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
					style="background-color: var(--color-brand-500); color: white;"
					data-testid="retry-import-button"
				>
					Erneut vollständig synchronisieren
				</button>
			{/if}
		</div>
		{#if job.cancel_requested_at}
			<p class="mt-3 text-sm" style="color: var(--text-secondary);" data-testid="cancel-audit">
				{cancellationAuditText(job)}
			</p>
		{/if}
	</section>

	{#if jobErrors.length > 0}
		<section class="glass-elevated p-6 rounded-lg mb-6" data-testid="job-errors-section">
			<h2 class="text-lg font-semibold mb-3" style="color: var(--text-primary);">Fehlerkontext</h2>
			<ul class="space-y-2 text-sm">
				{#each jobErrors as item (item.id)}
					<li style="color: var(--color-error-foreground);">
						{errorSubject(item)}
						({item.source_key}{item.source_record_id ? `:${item.source_record_id}` : ''}) [{item.stage}]
						({item.severity ?? 'blocking'})
						<div style="color: var(--text-secondary);">
							<TechnicalDetails text={item.message} />
						</div>
					</li>
				{/each}
			</ul>
			{#if jobErrorsTotal > 50}
				<div class="mt-4 flex items-center gap-3 text-sm">
					<button
						onclick={() => changeErrorsPage(jobErrorsPage - 1)}
						disabled={jobErrorsPage <= 1}
						data-testid="previous-errors-page"
					>
						Zurück
					</button>
					<span>Seite {jobErrorsPage}</span>
					<button
						onclick={() => changeErrorsPage(jobErrorsPage + 1)}
						disabled={jobErrorsPage * 50 >= jobErrorsTotal}
						data-testid="next-errors-page"
					>
						Weiter
					</button>
				</div>
			{/if}
		</section>
	{/if}

	{#if (job.status === 'completed' || job.status === 'completed_with_errors') && reviewSummary}
		<section class="mb-6" data-testid="review-section">
			<ReleaseCard
				heading="Prüfung: {reviewSummary.series_name}{hasFurtherEditions
					? `, ${reviewSummary.edition_name}`
					: ''}"
				kind="series"
				active={reviewSummary.series_active}
				outcomes={reviewSummary.outcomes}
				warning_count={reviewSummary.warning_count}
				blocking_count={reviewSummary.blocking_count}
				eligibility={reviewSummary.eligibility}
				sample_issue_numbers={reviewSummary.sample_issue_numbers}
				pending={actionPending}
				testid="review-summary"
				onrelease={(acknowledged) => release(reviewSummary!, MAIN_EDITION_KEY, acknowledged)}
			/>

			<div class="glass-elevated p-5 rounded-lg mb-5" data-testid="reference-checks">
				<h3 class="font-semibold mb-3">Referenzprüfungen</h3>
				<ul class="grid gap-2 text-sm md:grid-cols-2">
					{#each reviewSummary.reference_checks as check (check.issue_number)}
						<li>
							<strong>#{check.issue_number} {check.expected_title}</strong> –
							<span
								style:color={check.status === 'passed'
									? 'var(--text-primary)'
									: 'var(--color-error-foreground)'}
							>
								{check.status === 'passed' ? 'bestanden' : 'fehlgeschlagen'}
							</span>
							<br /><small>
								{check.expected_authors.join(', ')} · {check.expected_published_at}
							</small>
						</li>
					{/each}
				</ul>
			</div>

			{#if hasFurtherEditions}
				<section aria-labelledby="further-editions" data-testid="further-editions">
					<h2 id="further-editions" class="text-lg font-semibold">Weitere Auflagen</h2>
					<p class="mb-3 mt-1 text-sm" style="color: var(--text-secondary);">
						Jede Auflage wird einzeln freigegeben. Bis dahin ist sie nur für Admins sichtbar. Mit
						der ersten Freigabe gelten alle bisherigen Wünsche der Serie für jede Auflage.
					</p>
					{#each reviewSummary.editions as edition (edition.key)}
						<ReleaseCard
							heading={edition.name}
							kind="edition"
							active={edition.active}
							outcomes={edition.outcomes}
							warning_count={edition.warning_count}
							blocking_count={edition.blocking_count}
							eligibility={edition.eligibility}
							sample_issue_numbers={edition.sample_issue_numbers}
							pending={actionPending}
							testid="edition-review"
							onrelease={(acknowledged) => release(reviewSummary!, edition.key, acknowledged)}
						>
							{#if edition.identification || edition.source_url}
								<p class="mt-2 text-sm" style="color: var(--text-secondary);">
									{#if edition.identification}
										Erkennungsmerkmal: {edition.identification}{edition.source_url ? ' · ' : ''}
									{/if}
									{#if edition.source_url}
										<!-- eslint-disable svelte/no-navigation-without-resolve -->
										<a
											class="underline"
											href={edition.source_url}
											target="_blank"
											rel="noopener noreferrer"
										>
											Quelle der {edition.name}
										</a>
										<!-- eslint-enable svelte/no-navigation-without-resolve -->
									{/if}
								</p>
							{/if}
						</ReleaseCard>
					{/each}
				</section>
			{/if}

			<form
				class={[
					'glass-elevated p-4 rounded-lg mb-4 grid gap-3',
					hasFurtherEditions ? 'md:grid-cols-7' : 'md:grid-cols-6'
				]}
				onsubmit={(event) => {
					event.preventDefault();
					applyReviewFilters();
				}}
				data-testid="review-filters"
			>
				<label class="md:col-span-2 text-sm">
					<span class="block mb-1">Suche</span>
					<input
						class="w-full p-2 rounded"
						bind:value={query}
						placeholder="Nr., Titel, Autor, Quellen-ID"
					/>
				</label>
				{#if hasFurtherEditions}
					<label class="text-sm">
						<span class="block mb-1">Auflage</span>
						<select class="w-full p-2 rounded" bind:value={editionFilter}>
							<option value="">Alle</option>
							<option value={MAIN_EDITION_KEY}>{reviewSummary.edition_name}</option>
							{#each reviewSummary.editions as edition (edition.key)}
								<option value={edition.key}>{edition.name}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label class="text-sm">
					<span class="block mb-1">Ergebnis</span>
					<select class="w-full p-2 rounded" bind:value={outcomeFilter}>
						<option value="">Alle</option><option value="created">Neu</option><option
							value="updated"
						>
							Geändert
						</option><option value="unchanged">Unverändert</option><option value="skipped">
							Übersprungen
						</option><option value="failed">Fehlgeschlagen</option>
						<option value="not_processed">Nicht verarbeitet</option>
					</select>
				</label>
				<label class="text-sm">
					<span class="block mb-1">Risiko</span>
					<select class="w-full p-2 rounded" bind:value={severityFilter}>
						<option value="">Alle</option><option value="info">Info</option><option value="warning">
							Warnung
						</option><option value="blocking">Blocker</option>
					</select>
				</label>
				<label class="text-sm">
					<span class="block mb-1">Cover</span>
					<select class="w-full p-2 rounded" bind:value={coverFilter}>
						<option value="">Alle</option><option value="imported">Importiert</option><option
							value="reused"
						>
							Vorhanden
						</option><option value="missing_at_source">Nicht in Quelle</option><option
							value="not_permitted"
						>
							Nicht erlaubt
						</option><option value="fetch_failed">Abruf fehlgeschlagen</option><option
							value="invalid"
						>
							Ungültig
						</option><option value="storage_failed">Speichern fehlgeschlagen</option><option
							value="not_checked"
						>
							Nicht geprüft
						</option>
					</select>
				</label>
				<div class="flex flex-col justify-end gap-2 text-sm">
					<label><input type="checkbox" bind:checked={sampleOnly} /> Nur Stichprobe</label>
					<button
						class="px-3 py-2 rounded"
						style="background: var(--color-brand-500); color: white;"
					>
						Anwenden
					</button>
				</div>
			</form>

			<h3 class="text-lg font-semibold mb-3" style="color: var(--text-primary);">
				Importierte Hefte ({reviewTotal})
			</h3>
			{#if reviewLoading}
				<p>Lade Prüfergebnisse...</p>
			{:else if reviewItems.length === 0}
				<p style="color: var(--text-secondary);">Keine Ergebnisse für diese Filter.</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-sm" data-testid="issues-table">
						<thead>
							<tr style="border-bottom: 1px solid var(--border-default);">
								<th class="text-left py-3 px-2">Nr.</th><th class="text-left py-3 px-2">
									Ergebnis
								</th><th class="text-left py-3 px-2">Titel / Autor</th><th
									class="text-left py-3 px-2"
								>
									Datum / Teil
								</th><th class="text-left py-3 px-2">Cover</th><th class="text-left py-3 px-2">
									Quelle
								</th>
							</tr>
						</thead>
						<tbody>
							{#each reviewItems as item (item.id)}
								<tr style="border-bottom: 1px solid var(--border-default);" data-testid="issue-row">
									<td class="py-3 px-2">
										{issueNumberLabel(item)}
										{#if hasFurtherEditions}<br /><small>{item.edition_name}</small>{/if}
									</td>
									<td class="py-3 px-2">
										<strong>{item.outcome}</strong><br /><small>{item.severity}</small>
										{#if item.message}<div><TechnicalDetails text={item.message} /></div>{/if}
									</td>
									<td class="py-3 px-2">
										{item.title ?? '–'}<br /><small>{item.authors.join(', ') || '–'}</small>
									</td>
									<td class="py-3 px-2">
										{item.published_at ?? '–'}<br /><small>
											{item.part_number !== null && item.part_total !== null
												? `${item.part_number} von ${item.part_total}`
												: (item.cycle ?? '–')}
										</small>
									</td>
									<td class="py-3 px-2">
										{#if item.cover_local_path}
											<img
												src={item.cover_local_path}
												alt="Cover von #{issueNumberLabel(item)}: {item.title ?? 'Unbekannt'}"
												class="h-16 w-auto rounded"
											/>
										{/if}
										<small>
											{coverLabel(item.cover_status)}
											{#if item.cover_reason}
												<br /><TechnicalDetails text={item.cover_reason} />
											{/if}
										</small>
									</td>
									<td class="py-3 px-2">
										{#if item.source_url}
											<!-- eslint-disable svelte/no-navigation-without-resolve -->
											<a href={item.source_url} target="_blank" rel="noopener noreferrer">Quelle</a>
										{:else}–{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if reviewTotal > 50}
					<div class="mt-4 flex items-center gap-3 text-sm">
						<button
							onclick={() => changeReviewPage(reviewPage - 1)}
							disabled={reviewPage <= 1}
							data-testid="previous-review-page"
						>
							Zurück
						</button>
						<span>Seite {reviewPage}</span>
						<button
							onclick={() => changeReviewPage(reviewPage + 1)}
							disabled={reviewPage * 50 >= reviewTotal}
							data-testid="next-review-page"
						>
							Weiter
						</button>
					</div>
				{/if}
			{/if}
		</section>
	{/if}
{/if}
