<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Trade } from '#lib/api/trades.js';

	let { trade }: { trade: Trade } = $props();

	const label = $derived(
		trade.status === 'completed'
			? 'Abgeschlossen'
			: trade.status === 'cancelled'
				? 'Abgebrochen'
				: trade.status === 'accepted'
					? 'Aktiv'
					: trade.role === 'responder'
						? 'Vorschlag erhalten'
						: 'Vorgeschlagen'
	);
</script>

<article class="glass-elevated rounded-xl p-5" data-testid="trade-summary-card">
	<header class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="font-semibold">Tausch mit {trade.partner.display_name}</h2>
			<p class="mt-1 text-sm" style="color: var(--text-secondary);">
				{trade.my_offers.length} für {trade.partner_offers.length} Hefte
			</p>
		</div>
		<span class="member-badge">
			{label}
		</span>
	</header>
	<a href={resolve(`trades/${trade.id}`)} class="member-link mt-4"> Details und Nachrichten </a>
</article>
