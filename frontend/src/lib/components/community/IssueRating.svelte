<script lang="ts">
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import {
		fetchIssueRating,
		rateIssue,
		withdrawIssueRating,
		type IssueRating
	} from '#lib/api/issue-reviews.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { formatAverage } from '#lib/trades/ratings.js';

	const STARS = [1, 2, 3, 4, 5] as const;

	/** Mount one instance per issue. */
	let { issue_id }: { issue_id: number } = $props();

	const auth = getAuthState();
	const offline = getOfflineStatus();

	let rating = $state<IssueRating | null>(null);
	let pending = $state(false);
	let error = $state<string | null>(null);
	let message = $state('');
	let request = 0;

	async function load() {
		const current = ++request;
		error = null;
		try {
			const loaded = await fetchIssueRating(issue_id);
			if (current === request) rating = loaded;
		} catch {
			if (current === request) error = 'Bewertungen konnten nicht geladen werden.';
		}
	}

	$effect(() => {
		// The own rating depends on the session.
		void auth.isAuthenticated;
		if (offline.online) void load();
	});

	async function save(action: () => Promise<IssueRating>, done: string, failed: string) {
		if (pending) return;
		// An older response must not overwrite the result of this change.
		request++;
		pending = true;
		error = null;
		message = '';
		try {
			rating = await action();
			message = done;
		} catch {
			error = failed;
		} finally {
			pending = false;
		}
	}

	function rate(score: number) {
		void save(
			() => rateIssue(issue_id, score),
			'Bewertung gespeichert.',
			'Bewertung konnte nicht gespeichert werden.'
		);
	}

	function withdraw() {
		void save(
			() => withdrawIssueRating(issue_id),
			'Bewertung entfernt.',
			'Bewertung konnte nicht entfernt werden.'
		);
	}
</script>

<section
	class="glass-elevated mb-6 rounded-lg p-6"
	aria-labelledby="issue-rating-heading"
	data-testid="issue-rating"
>
	<h2
		id="issue-rating-heading"
		class="mb-2 text-lg font-semibold"
		style="color: var(--text-primary);"
	>
		Bewertung
	</h2>

	{#if rating}
		<p class="text-sm" style="color: var(--text-secondary);" data-testid="issue-rating-summary">
			{#if rating.average === null}
				Noch keine Bewertungen
			{:else}
				<span class="font-semibold" style="color: var(--text-primary);">
					{formatAverage(rating.average)} von 5 Sternen
				</span>
				({rating.count}
				{rating.count === 1 ? 'Bewertung' : 'Bewertungen'})
			{/if}
		</p>
	{:else if !offline.online}
		<p class="text-sm" style="color: var(--text-secondary);">
			Bewertungen benötigen eine Internetverbindung.
		</p>
	{:else if !error}
		<p class="text-sm" style="color: var(--text-secondary);">Bewertungen werden geladen …</p>
	{/if}

	{#if auth.isAuthenticated && rating && offline.online}
		<div class="mt-4" role="group" aria-label="Deine Bewertung" aria-busy={pending}>
			<p class="mb-1 text-xs" style="color: var(--text-secondary);">
				{rating.my_score === null
					? 'Wie gefällt dir dieses Heft?'
					: `Deine Bewertung: ${rating.my_score} von 5`}
			</p>
			<div class="flex flex-wrap items-center gap-1">
				{#each STARS as star (star)}
					<button
						type="button"
						class={[
							'star cursor-pointer rounded-lg text-3xl leading-none',
							star <= (rating.my_score ?? 0) && 'filled'
						]}
						aria-label={star === 1 ? '1 Stern' : `${star} Sterne`}
						aria-pressed={rating.my_score === star}
						onclick={() => rate(star)}
						data-testid="issue-star-{star}"
					>
						{star <= (rating.my_score ?? 0) ? '★' : '☆'}
					</button>
				{/each}
				{#if rating.my_score !== null}
					<button
						type="button"
						class="ml-2 cursor-pointer text-sm underline"
						style="color: var(--text-secondary);"
						onclick={withdraw}
						data-testid="withdraw-issue-rating"
					>
						Bewertung entfernen
					</button>
				{/if}
			</div>
		</div>
	{/if}

	<p class="mt-2 text-sm" role="status" data-testid="issue-rating-message">{message}</p>
	{#if error}
		<p class="text-sm" role="alert" style="color: var(--color-error-foreground);">
			{error}
			{#if !rating}
				<button type="button" class="cursor-pointer underline" onclick={load}>
					Erneut versuchen
				</button>
			{/if}
		</p>
	{/if}
</section>

<style>
	.star {
		min-width: 2.75rem;
		min-height: 2.75rem;
		color: var(--text-tertiary);
	}

	.star.filled {
		color: var(--color-warning);
	}
</style>
