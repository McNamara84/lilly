<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { reportReceivedRating } from '#lib/api/reports.js';
	import { fetchTrade, rateTrade, withdrawTradeRating, type Trade } from '#lib/api/trades.js';
	import ReportDialog from '#lib/components/reports/ReportDialog.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { RATING_REASONS } from '#lib/reports/reasons.js';
	import { RATING_CRITERIA, RATING_SCALE } from '#lib/trades/ratings.js';

	let { trade, onchange }: { trade: Trade; onchange: (trade: Trade) => void } = $props();

	let scores = $state<{ reliability: number | null; condition_accuracy: number | null }>(
		untrack(() => ({
			reliability: trade.my_rating?.reliability ?? null,
			condition_accuracy: trade.my_rating?.condition_accuracy ?? null
		}))
	);
	let pending = $state(false);
	let error = $state<string | null>(null);
	let message = $state<string | null>(null);

	let reporting = $state(false);

	const partnerDeleted = $derived(trade.partner.id === null);
	const reportState = $derived.by(() => {
		switch (trade.received_rating_report) {
			case 'open':
				return 'Du hast die Bewertung gemeldet. Die Administration prüft sie.';
			case 'removed':
				return 'Die Administration hat die Bewertung nach deiner Meldung entfernt. Sie zählt nicht mehr.';
			case 'dismissed':
				return trade.received_rating
					? 'Die Administration hat deine Meldung geprüft. Die Bewertung bleibt bestehen.'
					: 'Deine Meldung ist abgeschlossen. Die Bewertung wurde zurückgezogen.';
			default:
				return null;
		}
	});

	async function closeReport() {
		reporting = false;
		await tick();
		(
			document.getElementById('report-rating') ?? document.getElementById('rating-report-state')
		)?.focus();
	}

	async function run(action: () => Promise<Trade>, done: string, failed: string) {
		pending = true;
		error = null;
		message = null;
		try {
			onchange(await action());
			message = done;
		} catch (cause) {
			if ((cause as { code?: string } | null)?.code === 'trade_rating_removed') {
				onchange({ ...trade, my_rating: null, my_rating_removed: true });
				await tick();
				document.getElementById('own-rating-removed')?.focus();
				return;
			}
			error = errorMessage(cause, failed);
		} finally {
			pending = false;
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const { reliability, condition_accuracy } = scores;
		if (reliability === null || condition_accuracy === null) {
			message = null;
			error = 'Bitte wähle für beide Fragen einen Wert.';
			return;
		}
		await run(
			() => rateTrade(trade.id, { reliability, condition_accuracy }),
			'Bewertung gespeichert.',
			'Die Bewertung konnte nicht gespeichert werden.'
		);
	}

	async function withdraw() {
		await run(
			async () => {
				await withdrawTradeRating(trade.id);
				scores = { reliability: null, condition_accuracy: null };
				// The rating is gone even if the new averages cannot be loaded.
				return fetchTrade(trade.id).catch(() => ({ ...trade, my_rating: null }));
			},
			'Bewertung zurückgezogen.',
			'Die Bewertung konnte nicht zurückgezogen werden.'
		);
	}
</script>

<section
	class="glass-elevated mt-5 rounded-xl p-5"
	aria-labelledby="rating-heading"
	data-testid="trade-rating"
>
	<h2 id="rating-heading" class="font-semibold">Bewertung</h2>

	{#if trade.received_rating}
		<p class="mt-2 text-sm" data-testid="received-rating">
			{trade.partner.display_name} hat dich bewertet: Zuverlässigkeit {trade.received_rating
				.reliability} von 5, Zustandsangaben {trade.received_rating.condition_accuracy} von 5.
		</p>
	{/if}
	{#if reportState}
		<p id="rating-report-state" tabindex="-1" class="mt-2 text-sm" data-testid="report-state">
			{reportState}
		</p>
	{/if}
	{#if trade.received_rating && trade.received_rating_report !== 'open'}
		<button
			type="button"
			id="report-rating"
			class="mt-1 cursor-pointer text-sm underline"
			aria-haspopup="dialog"
			onclick={() => (reporting = true)}
			data-testid="report-rating"
		>
			Bewertung melden
		</button>
	{/if}

	{#if trade.my_rating_removed}
		<p id="own-rating-removed" tabindex="-1" class="mt-2 text-sm" data-testid="own-rating-removed">
			Die Administration hat deine Bewertung zu diesem Tausch nach einer Meldung entfernt. Für
			diesen Tausch kannst du keine neue Bewertung abgeben. Andere Tausche kannst du weiterhin
			bewerten.
		</p>
	{:else if partnerDeleted}
		<p class="mt-2 text-sm" style="color: var(--text-secondary);" data-testid="rating-unavailable">
			Das andere Konto wurde gelöscht und kann nicht mehr bewertet werden.
		</p>
	{:else}
		<p class="mt-2 text-sm" style="color: var(--text-secondary);">
			Freiwillig: Wie lief der Tausch mit {trade.partner.display_name}? Beide Werte fließen in die
			Durchschnittswerte ein, die Tauschpartner sehen. {trade.partner.display_name} sieht deine Bewertung
			auch bei diesem Tausch.
		</p>

		<form class="mt-4 space-y-5" onsubmit={save} novalidate>
			{#each RATING_CRITERIA as criterion (criterion.key)}
				<fieldset aria-describedby="{criterion.key}-hint" disabled={pending}>
					<legend class="text-sm font-medium">{criterion.label}</legend>
					<p id="{criterion.key}-hint" class="mt-1 text-xs" style="color: var(--text-secondary);">
						{criterion.hint}
					</p>
					<div class="mt-2 flex flex-wrap gap-2">
						{#each RATING_SCALE as { score, label } (score)}
							<label
								class="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm"
								style="background: var(--glass);"
							>
								<input
									type="radio"
									name={criterion.key}
									value={score}
									bind:group={scores[criterion.key]}
									data-testid="{criterion.key}-{score}"
								/>
								{score} – {label}
							</label>
						{/each}
					</div>
				</fieldset>
			{/each}

			<div class="flex flex-wrap gap-3">
				<button
					type="submit"
					disabled={pending}
					class="cursor-pointer rounded-lg px-4 py-2 font-semibold disabled:opacity-50"
					style="background: var(--color-brand-500); color: #000;"
					data-testid="save-rating"
				>
					{trade.my_rating ? 'Bewertung ändern' : 'Bewertung speichern'}
				</button>
				{#if trade.my_rating}
					<button
						type="button"
						onclick={withdraw}
						disabled={pending}
						class="cursor-pointer rounded-lg px-4 py-2 disabled:opacity-50"
						style="background: var(--glass);"
						data-testid="withdraw-rating"
					>
						Bewertung zurückziehen
					</button>
				{/if}
			</div>
		</form>
		<p class="mt-3 text-sm" role="status" data-testid="rating-message">{message ?? ''}</p>
		{#if error}
			<p class="text-sm" role="alert" style="color: var(--color-error-foreground);">{error}</p>
		{/if}
	{/if}
</section>

{#if reporting}
	<ReportDialog
		heading="Bewertung melden"
		hint="Admins sehen die Bewertung und die Eckdaten des Tauschs, aber keine Nachrichten. Eine schlechte, aber ehrliche Bewertung wird nicht entfernt."
		done="Danke, deine Meldung ist angekommen. Das Ergebnis siehst du hier beim Tausch, und du bekommst eine Benachrichtigung."
		reasons={RATING_REASONS}
		send={async (reason, note) => onchange(await reportReceivedRating(trade.id, reason, note))}
		onclose={closeReport}
	/>
{/if}
