/** Scale of both partner ratings; the backend accepts the same values. */
export const RATING_SCALE = [
	{ score: 1, label: 'Sehr schlecht' },
	{ score: 2, label: 'Schlecht' },
	{ score: 3, label: 'In Ordnung' },
	{ score: 4, label: 'Gut' },
	{ score: 5, label: 'Sehr gut' }
] as const;

export const RATING_CRITERIA = [
	{
		key: 'reliability',
		label: 'Zuverlässigkeit',
		hint: 'Absprachen eingehalten, Nachrichten beantwortet und wie vereinbart verschickt.'
	},
	{
		key: 'condition_accuracy',
		label: 'Zustandsangaben',
		hint: 'Die erhaltenen Hefte entsprachen dem angegebenen Zustand.'
	}
] as const;

export function formatAverage(value: number): string {
	return value.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
