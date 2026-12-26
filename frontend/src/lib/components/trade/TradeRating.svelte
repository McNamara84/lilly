<script lang="ts">
	import { untrack } from 'svelte';
	import { fetchTrade, rateTrade, withdrawTradeRating, type Trade } from '#lib/api/trades.js';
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

	const partnerDeleted = $derived(trade.partner.id === null);

	async function run(action: () => Promise<Trade>, done: string, failed: string) {
		pending = true;
		error = null;
		message = null;
		try {
			onchange(await action());
			message = done;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : failed;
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
			'Bewertung konnte nicht gespeichert werden.'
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
			'Bewertung konnte nicht zurückgezogen werden.'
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

	{#if partnerDeleted}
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
