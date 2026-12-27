<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		dismissReport,
		removeReportedContent,
		ReportError,
		type ReportedEntry
	} from '#lib/api/reports.js';
	import { reasonLabel } from '#lib/reports/reasons.js';
	import { getAdminReports, loadAdminReports } from '#lib/stores/admin-reports.svelte.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	const STATUS = {
		proposed: 'vorgeschlagen',
		accepted: 'aktiv',
		cancelled: 'abgebrochen',
		completed: 'abgeschlossen'
	};

	const reports = getAdminReports();
	const current = $derived(reports.current);
	const shown = $derived(
		current?.entries.reduce((sum, entry) => sum + entry.reports.length, 0) ?? 0
	);
	let pending = $state<number | null>(null);
	let message = $state('');
	let failed = $state(false);
	let heading: HTMLHeadingElement;

	const formatTime = (value: string) => parseApiTimestamp(value).toLocaleString('de-DE');
	const contentExists = ({ content }: ReportedEntry) =>
		content.kind === 'issue_comment' ? content.text !== null : content.scores !== null;

	async function decide(entry: ReportedEntry, remove: boolean) {
		if (pending !== null) return;
		const what =
			entry.content.kind === 'issue_comment' ? 'diesen Kommentar' : 'diese Tauschbewertung';
		if (remove && !window.confirm(`Möchtest du ${what} endgültig entfernen?`)) return;
		const reportId = entry.reports[0].id;
		pending = reportId;
		message = '';
		try {
			await (remove ? removeReportedContent : dismissReport)(reportId);
			failed = false;
			message = remove
				? 'Der Inhalt wurde entfernt und die Meldung abgeschlossen.'
				: 'Die Meldung wurde abgeschlossen.';
		} catch (cause) {
			failed = true;
			message = cause instanceof ReportError ? cause.message : 'Das hat gerade nicht funktioniert.';
		}
		await loadAdminReports();
		pending = null;
		// The button that had the focus may have disappeared together with its entry.
		heading.focus();
	}
</script>

<svelte:head>
	<title>Meldungen – LILLY Admin</title>
</svelte:head>

<h1
	bind:this={heading}
	tabindex="-1"
	class="mb-2 text-2xl font-bold"
	style="color: var(--text-primary);"
	data-testid="admin-reports-title"
>
	Meldungen
</h1>
<p class="mb-6 text-sm" style="color: var(--text-secondary);">
	Mitglieder haben diese Inhalte gemeldet. Bis zu deiner Entscheidung bleiben sie sichtbar. Eine
	Entscheidung schließt alle Meldungen zum selben Inhalt ab.
</p>

{#if reports.failed}
	<div
		class="mb-4 rounded-lg p-4"
		style="background-color: var(--color-error-100); color: var(--color-error-700);"
		role="alert"
		data-testid="error-message"
	>
		Die Meldungen konnten nicht geladen werden.
		<button class="cursor-pointer underline" onclick={loadAdminReports}>Erneut versuchen</button>
	</div>
{/if}
<p
	role="status"
	class="mb-4 text-sm empty:hidden"
	style:color={failed ? 'var(--color-error-foreground)' : 'var(--text-primary)'}
	data-testid="decision-message"
>
	{message}
</p>

{#if current}
	{#if current.entries.length === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			Zurzeit gibt es keine offenen Meldungen.
		</p>
	{:else if current.total > shown}
		<p class="mb-4 text-sm" data-testid="more-reports">
			Du siehst die {shown} ältesten von {current.total} Meldungen. Die übrigen rücken nach.
		</p>
	{/if}
	<ul class="space-y-4" aria-busy={pending !== null}>
		{#each current.entries as entry (entry.reports[0].id)}
			{@const { content } = entry}
			{@const headingId = `report-${entry.reports[0].id}`}
			<li>
				<article
					class="glass-elevated rounded-lg p-4 sm:p-5"
					aria-labelledby={headingId}
					data-testid="reported-entry"
				>
					{#if content.kind === 'issue_comment'}
						<h2 id={headingId} class="font-semibold">
							Kommentar zu
							<a class="underline" href={resolve('/issues/[id]', { id: String(content.issue_id) })}>
								{content.series_name}
								{content.issue_number}: {content.issue_title}
							</a>
						</h2>
						{#if content.text === null}
							<p class="mt-2 text-sm" data-testid="content-gone">
								Das Mitglied hat den Kommentar inzwischen gelöscht.
							</p>
						{:else}
							<blockquote
								class="mt-2 rounded-lg p-3 text-sm break-words whitespace-pre-wrap"
								style="background: var(--glass);"
								data-testid="reported-text"
							>
								{content.text}
							</blockquote>
							{#if content.hidden}
								<p class="mt-2 text-sm" data-testid="content-hidden">
									Zurzeit nicht öffentlich: Die Serie ist ausgeblendet oder das Konto zur Löschung
									vorgemerkt.
								</p>
							{/if}
						{/if}
					{:else}
						<h2 id={headingId} class="font-semibold">
							Tauschbewertung für {content.rated_name} von {content.rater_name}
						</h2>
						<p class="mt-1 text-sm" style="color: var(--text-secondary);">
							Tausch {content.trade_id}, {STATUS[content.trade_status]}
							{#if content.trade_completed_at}am {formatTime(content.trade_completed_at)}{/if}
						</p>
						{#if content.scores}
							<p class="mt-2 text-sm" data-testid="reported-scores">
								Zuverlässigkeit {content.scores.reliability} von 5, Zustandsangaben {content.scores
									.condition_accuracy} von 5
							</p>
							<p class="mt-2 text-sm" style="color: var(--text-secondary);">
								Eine schlechte, aber ehrliche Bewertung ist kein Grund zum Entfernen. Nach dem
								Entfernen kann {content.rater_name} diesen Tausch nicht noch einmal bewerten.
							</p>
						{:else}
							<p class="mt-2 text-sm" data-testid="content-gone">
								Die Bewertung wurde inzwischen zurückgezogen.
							</p>
						{/if}
					{/if}

					<h3 class="mt-4 text-sm font-semibold">
						{entry.reports.length === 1 ? 'Eine Meldung' : `${entry.reports.length} Meldungen`}
					</h3>
					<ul class="mt-1 space-y-2 text-sm">
						{#each entry.reports as report (report.id)}
							<li data-testid="open-report">
								<span class="font-medium">{reasonLabel(report.reason)}</span>
								<span style="color: var(--text-secondary);">
									·
									<time datetime={parseApiTimestamp(report.created_at).toISOString()}>
										{formatTime(report.created_at)}
									</time>
								</span>
								{#if report.note}
									<p class="break-words whitespace-pre-wrap" data-testid="report-note-text">
										{report.note}
									</p>
								{/if}
								{#if report.content_changed}
									<p data-testid="content-changed">
										Der Inhalt wurde nach dieser Meldung geändert.
									</p>
								{/if}
							</li>
						{/each}
					</ul>

					<div class="mt-4 flex flex-wrap gap-3">
						<button
							type="button"
							class="btn variant-soft"
							disabled={pending !== null}
							onclick={() => decide(entry, false)}
							aria-describedby={headingId}
							data-testid="dismiss-report"
						>
							{contentExists(entry) ? 'Inhalt behalten' : 'Meldung abschließen'}
						</button>
						{#if contentExists(entry)}
							<button
								type="button"
								class="btn variant-soft"
								style="color: var(--color-error-foreground);"
								disabled={pending !== null}
								onclick={() => decide(entry, true)}
								aria-describedby={headingId}
								data-testid="remove-content"
							>
								{content.kind === 'issue_comment' ? 'Kommentar entfernen' : 'Bewertung entfernen'}
							</button>
						{/if}
					</div>
				</article>
			</li>
		{/each}
	</ul>
{:else if !reports.failed}
	<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Meldungen …</p>
{/if}
