<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { fetchCommunityStatistics, type CommunityStatistics } from '#lib/api/community.js';
	import { coverEditionNote } from '#lib/collection/editions.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import MemberAvatar from '#lib/components/community/MemberAvatar.svelte';
	import StatsCard from '#lib/components/stats/StatsCard.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	let statistics = $state.raw<CommunityStatistics | null>(null);
	let error = $state<string | null>(null);

	$effect(() => {
		void load();
	});

	async function load() {
		error = null;
		try {
			statistics = await fetchCommunityStatistics();
		} catch (cause) {
			error = errorMessage(cause, 'Die Statistik konnte nicht geladen werden.');
		}
	}

	function count(value: number, singular: string, plural: string): string {
		return `${value.toLocaleString('de-DE')} ${value === 1 ? singular : plural}`;
	}

	function calculatedAt(generatedAt: string): string {
		return parseApiTimestamp(generatedAt).toLocaleString('de-DE', {
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	}
</script>

{#snippet rankPosition(rank: number)}
	<span class="w-14 shrink-0 text-sm font-semibold" style="color: var(--text-secondary);">
		Platz {rank}
	</span>
{/snippet}

{#snippet ranking(
	id: string,
	title: string,
	rule: string,
	entries: number,
	empty: string,
	list: Snippet
)}
	<section
		class="ranking glass-elevated mb-6 rounded-lg p-6"
		aria-labelledby="{id}-heading"
		data-testid={id}
	>
		<h2 id="{id}-heading" class="text-lg font-semibold">{title}</h2>
		<p class="mt-1 mb-4 text-sm" style="color: var(--text-secondary);" data-testid="{id}-rule">
			{rule}
		</p>
		{#if entries === 0}
			<p class="text-sm" data-testid="{id}-empty">{empty}</p>
		{:else}
			<ol class="space-y-3">{@render list()}</ol>
		{/if}
	</section>
{/snippet}

<svelte:head>
	<title>Community-Statistik – LILLY</title>
</svelte:head>

<h1 class="text-2xl font-bold">
	<span class="member-title">Community-Statistik</span><span class="guest-only">
		LILLY in Zahlen
	</span>
</h1>

{#if error}
	<p class="mt-4" role="alert" style="color: var(--color-error-foreground);">{error}</p>
	<button type="button" class="mt-3 cursor-pointer text-sm underline" onclick={load}>
		Erneut versuchen
	</button>
{:else if !statistics}
	<p class="mt-4" data-testid="statistics-loading">Statistik wird geladen …</p>
{:else}
	<p class="mt-2 mb-6 text-sm" style="color: var(--text-secondary);" data-testid="statistics-date">
		Stand: {calculatedAt(statistics.generated_at)} Uhr. Die Zahlen werden beim Aufruf neu berechnet, sobald
		sie älter als {statistics.rules.refresh_minutes} Minuten sind.
	</p>

	<div class="totals mb-3 grid grid-cols-1 gap-4 sm:grid-cols-3" data-testid="statistics-totals">
		<StatsCard
			label="Sammelnde Mitglieder"
			value={statistics.totals.collectors.toLocaleString('de-DE')}
		/>
		<StatsCard label="Hefte erfasst" value={statistics.totals.copies.toLocaleString('de-DE')} />
		<StatsCard
			label="Abgeschlossene Tausche"
			value={statistics.totals.completed_trades.toLocaleString('de-DE')}
		/>
	</div>
	<p class="mb-6 text-sm" style="color: var(--text-secondary);">
		Mitglieder mit mindestens einem vorhandenen Heft, alle ihre Exemplare einschließlich doppelter
		und alle abgeschlossenen Tausche seit dem Start.
	</p>

	{#snippet series()}
		{#each statistics!.popular_series as entry (entry.series_slug)}
			<li class="flex items-baseline gap-3">
				{@render rankPosition(entry.rank)}
				<div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-3">
					<a href={resolve(`series/${entry.series_slug}`)} class="link break-words">
						{entry.series_name}
					</a>
					<span class="block shrink-0 text-sm">
						{count(entry.collector_count, 'Mitglied', 'Mitglieder')}
					</span>
				</div>
			</li>
		{/each}
	{/snippet}
	{@render ranking(
		'popular-series',
		'Beliebte Serien',
		`Aktueller Stand: Gezählt werden Mitglieder, die mindestens ein Heft der Serie besitzen, jedes Mitglied einmal je Serie. Eine Serie erscheint ab ${statistics.rules.minimum_members} Mitgliedern.`,
		statistics.popular_series.length,
		`Noch keine Serie wird von mindestens ${statistics.rules.minimum_members} Mitgliedern gesammelt.`,
		series
	)}

	{#snippet issues()}
		{#each statistics!.wanted_issues as entry (entry.issue_id)}
			<li class="flex items-center gap-3">
				{@render rankPosition(entry.rank)}
				<IssueCover
					src={entry.cover_local_path}
					issue_number={entry.issue_number}
					title={entry.title}
					series_name={entry.series_name}
					class="h-20 w-14 shrink-0 rounded"
				/>
				<div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-3">
					<div class="min-w-0">
						<a href={resolve(`issues/${entry.issue_id}`)} class="link break-words">
							{entry.series_name} #{entry.issue_number}: {entry.title}
						</a>
						{#if entry.cover_local_path && entry.cover_edition}
							<!-- The image is too small to carry the note itself. -->
							<span class="block text-xs" style="color: var(--text-secondary);">
								{coverEditionNote(entry.cover_edition)}
							</span>
						{/if}
					</div>
					<span class="block shrink-0 text-sm">
						{count(entry.member_count, 'Mitglied', 'Mitglieder')}
					</span>
				</div>
			</li>
		{/each}
	{/snippet}
	{@render ranking(
		'wanted-issues',
		'Häufig gesuchte Hefte',
		`Aktueller Stand: Gezählt werden Mitglieder, auf deren Wunschliste das Heft steht. Wünsche aus einem angenommenen Tausch zählen nicht mehr. Ein Heft erscheint ab ${statistics.rules.minimum_members} Mitgliedern.`,
		statistics.wanted_issues.length,
		`Noch kein Heft wird von mindestens ${statistics.rules.minimum_members} Mitgliedern gesucht.`,
		issues
	)}

	{#snippet traders()}
		{#each statistics!.active_traders as entry, index (entry.member?.id ?? `hidden-${index}`)}
			<li class="flex items-center gap-3" data-testid="active-trader">
				{@render rankPosition(entry.rank)}
				<MemberAvatar
					name={entry.member?.display_name ?? ''}
					src={entry.member?.avatar_url ?? null}
				/>
				<div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-3">
					{#if entry.member}
						<a href={resolve(`users/${entry.member.id}`)} class="link break-words">
							{entry.member.display_name}
						</a>
					{:else}
						<span style="color: var(--text-secondary);">Mitglied mit privatem Profil</span>
					{/if}
					<span class="block shrink-0 text-sm">
						{count(entry.trade_count, 'Tausch', 'Tausche')}
					</span>
				</div>
			</li>
		{/each}
	{/snippet}
	{@render ranking(
		'active-traders',
		'Aktive Tauschpartner',
		`Letzte ${statistics.rules.trade_window_days} Tage: Gezählt werden Tausche, deren Erhalt beide Seiten bestätigt haben. Abgebrochene und offene Tausche zählen nicht. Namen erscheinen nur bei öffentlichem Profil.`,
		statistics.active_traders.length,
		`In den letzten ${statistics.rules.trade_window_days} Tagen wurde kein Tausch abgeschlossen.`,
		traders
	)}

	<section class="text-sm" style="color: var(--text-secondary);" aria-labelledby="rules-heading">
		<h2 id="rules-heading" class="mb-2 font-semibold">So wird gezählt</h2>
		<ul class="list-inside list-disc space-y-1">
			<li>
				Private Sammlungen und Wunschlisten zählen nur in den Summen mit. Wem sie gehören, wird
				nirgends angezeigt.
			</li>
			<li>
				Gelöschte und deaktivierte Konten sowie nicht veröffentlichte Serien zählen nicht mit.
			</li>
			<li>
				Gleiche Werte teilen sich einen Platz, danach wird entsprechend weitergezählt. Jede
				Rangliste zeigt höchstens {statistics.rules.ranking_limit} Einträge.
			</li>
		</ul>
	</section>
{/if}
