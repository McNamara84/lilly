/** Publication status of a series as documented in the API contract. */
export const SERIES_STATUS_LABELS = {
	running: 'Laufend',
	completed: 'Abgeschlossen',
	cancelled: 'Eingestellt'
} as const;

export type SeriesStatus = keyof typeof SERIES_STATUS_LABELS;

/** Undefined for a status that this version does not know yet. */
export function seriesStatusLabel(status: string): string | undefined {
	return (SERIES_STATUS_LABELS as Record<string, string | undefined>)[status];
}
