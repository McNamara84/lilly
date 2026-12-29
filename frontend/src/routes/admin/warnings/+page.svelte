<script lang="ts">
	import { resolve } from '$app/paths';
	import { retryFeedbackDelivery, type FailedFeedbackDelivery } from '#lib/api/admin.js';
	import TechnicalDetails from '#lib/components/admin/TechnicalDetails.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { getAdminWarnings, loadAdminWarnings } from '#lib/stores/admin-warnings.svelte.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	const FAILURES: Record<string, string> = {
		not_configured: 'Auf dem Server ist kein Mailversand eingerichtet.',
		address_invalid: 'Die Adresse ist ungültig.',
		rejected: 'Der Mailserver hat die Nachricht abgelehnt.',
		unreachable: 'Der Mailserver war nicht erreichbar.',
		recipient_unavailable: 'Das Konto kann keine Feedback-Mails mehr empfangen.',
		expired: 'Der Text wurde nach Ablauf der Aufbewahrungsfrist gelöscht.'
	};
	const FINDINGS: Record<string, string> = {
		gap: 'Lücke in der Nummernfolge',
		duplicate: 'Doppelte Hefte',
		malformed_value: 'Fehlerhafte Angaben',
		missing_date: 'Fehlendes Erscheinungsdatum',
		unsupported_structure: 'Nicht unterstützter Aufbau der Quelle',
		outdated: 'Quelle wird möglicherweise nicht mehr gepflegt',
		unknown_novel: 'Unbekannter Roman',
		missing_source: 'Fehlender Beleg'
	};
	const CATEGORIES = {
		bug: 'Fehler',
		idea: 'Idee',
		usability: 'Bedienbarkeit',
		other: 'Sonstiges'
	};

	const warnings = getAdminWarnings();
	const current = $derived(warnings.current);
	let pending = $state<number | null>(null);
	let message = $state('');
	let retryFailed = $state(false);

	const formatDate = (date: string) => parseApiTimestamp(date).toLocaleString('de-DE');

	async function retry(delivery: FailedFeedbackDelivery) {
		pending = delivery.id;
		message = '';
		try {
			await retryFeedbackDelivery(delivery.id);
			retryFailed = false;
			message = `Die Mail an ${delivery.recipient_name} wird erneut gesendet. Schlägt sie wieder fehl, erscheint sie hier noch einmal.`;
		} catch (cause) {
			retryFailed = true;
			message = errorMessage(
				cause,
				`Die Mail an ${delivery.recipient_name} konnte nicht erneut gesendet werden.`
			);
		}
		await loadAdminWarnings();
		pending = null;
	}
</script>

<svelte:head>
	<title>Hinweise – LILLY Admin</title>
</svelte:head>

<h1
	class="text-2xl font-bold mb-2"
	style="color: var(--text-primary);"
	data-testid="admin-warnings-title"
>
	Hinweise
</h1>
<p class="mb-6 text-sm" style="color: var(--text-secondary);">
	Hier steht, was jemand aus der Administration ansehen sollte. Bestehende Daten ändert LILLY
	deswegen nicht.
</p>

{#if warnings.failed}
	<div
		class="p-4 rounded-lg mb-4"
		style="background-color: var(--color-error-100); color: var(--color-error-700);"
		role="alert"
		data-testid="error-message"
	>
		Die Hinweise konnten nicht geladen werden.
		<button class="cursor-pointer underline" onclick={loadAdminWarnings}>Erneut versuchen</button>
	</div>
{/if}
<p
	role="status"
	class="mb-4 text-sm empty:hidden"
	style:color={retryFailed ? 'var(--color-error-foreground)' : 'var(--text-primary)'}
	data-testid="retry-message"
>
	{message}
</p>

{#if current}
	{#if warnings.count === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			Zurzeit gibt es keine Hinweise.
		</p>
	{/if}

	{#if current.setup.length > 0}
		<section class="mb-8" aria-labelledby="setup-warnings">
			<h2 id="setup-warnings" class="mb-3 text-lg font-semibold">Einrichtung</h2>
			<p class="mb-3 text-sm" style="color: var(--text-secondary);">
				Diese Einstellungen stehen in der Umgebungsdatei auf dem Server. Änderungen wirken nach dem
				nächsten Deployment.
			</p>
			<ul class="space-y-3">
				{#each current.setup as code (code)}
					<li class="glass-elevated rounded-lg p-4" data-testid="setup-warning">
						{#if code === 'imprint_missing'}
							<h3 class="font-medium">Das Impressum fehlt</h3>
							<p class="text-sm">
								Besucher sehen unter „Impressum“ und in der Datenschutzerklärung nicht, wer LILLY
								betreibt. Trage <code>IMPRINT_OPERATOR_NAME</code>, <code>IMPRINT_ADDRESS</code> und
								<code>IMPRINT_EMAIL</code> ein.
							</p>
						{:else if code === 'passkeys_disabled'}
							<h3 class="font-medium">Passkeys sind abgeschaltet</h3>
							<p class="text-sm">
								Niemand kann sich mit einem Passkey registrieren oder anmelden. Trage
								<code>WEBAUTHN_RP_ID</code> und <code>WEBAUTHN_ALLOWED_ORIGINS</code> ein.
							</p>
						{:else if code === 'privacy_version_ignored'}
							<h3 class="font-medium">
								<code>PRIVACY_POLICY_VERSION</code> hat keine Wirkung
							</h3>
							<p class="text-sm">
								Die Version der Datenschutzerklärung gehört jetzt zur installierten Version von
								LILLY. Entferne die Zeile.
							</p>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if current.series.length > 0}
		<section class="mb-8" aria-labelledby="series-warnings">
			<h2 id="series-warnings" class="mb-3 text-lg font-semibold">Unvollständige Quellen</h2>
			<ul class="space-y-3">
				{#each current.series as series (series.series_slug)}
					<li class="glass-elevated rounded-lg p-4" data-testid="series-warning">
						<h3 class="font-medium">{series.series_name}</h3>
						<p class="text-sm" style="color: var(--text-secondary);">
							Geprüft am {formatDate(series.checked_at)}. Die Serie bleibt sichtbar.
						</p>
						<ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
							{#if series.import_failed}
								<li>
									Der letzte Import ist fehlgeschlagen.
									{#if series.error_message}
										<TechnicalDetails text={series.error_message} />
									{/if}
								</li>
							{/if}
							{#each series.findings as finding, index (index)}
								<li>
									{finding.edition_name ? `${finding.edition_name}, ` : ''}{FINDINGS[
										finding.code
									] ?? finding.code}. <TechnicalDetails text={finding.message} />
								</li>
							{/each}
						</ul>
						<a
							class="mt-2 inline-block text-sm underline"
							href={resolve('/admin/import/[id]', { id: String(series.import_job_id) })}
						>
							Import ansehen
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if current.feedback_deliveries.length > 0}
		<section aria-labelledby="feedback-warnings">
			<h2 id="feedback-warnings" class="mb-3 text-lg font-semibold">Nicht zugestelltes Feedback</h2>
			<ul class="space-y-3">
				{#each current.feedback_deliveries as delivery (delivery.id)}
					<li
						class="glass-elevated flex flex-wrap items-center justify-between gap-3 rounded-lg p-4"
						data-testid="feedback-warning"
					>
						<div>
							<h3 class="font-medium">Mail an {delivery.recipient_name}</h3>
							<p class="text-sm" style="color: var(--text-secondary);">
								{delivery.category ? CATEGORIES[delivery.category] : 'Ohne Kategorie'} vom {formatDate(
									delivery.submitted_at
								)}, {delivery.attempts === 1 ? 'ein Versuch' : `${delivery.attempts} Versuche`}
							</p>
							<p class="text-sm">
								{FAILURES[delivery.failure ?? ''] ?? 'Der Grund ist unbekannt.'}
							</p>
						</div>
						{#if delivery.retryable}
							<button
								class="btn variant-soft"
								disabled={pending !== null}
								onclick={() => retry(delivery)}
								aria-label="Mail an {delivery.recipient_name} erneut senden"
								data-testid="retry-delivery"
							>
								{pending === delivery.id ? 'Wird gesendet …' : 'Erneut senden'}
							</button>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{:else if !warnings.failed}
	<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Hinweise …</p>
{/if}
