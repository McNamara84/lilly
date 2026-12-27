import type { CommentReportReason, OpenReport, RatingReportReason } from '#lib/api/reports.js';

export interface ReasonOption<T extends string> {
	value: T;
	label: string;
}

export const COMMENT_REASONS: ReasonOption<CommentReportReason>[] = [
	{ value: 'insult', label: 'Beleidigung, Hass oder Drohung' },
	{ value: 'spam', label: 'Werbung oder Spam' },
	{ value: 'personal_data', label: 'Persönliche Daten von jemandem' },
	{ value: 'illegal', label: 'Rechtswidriger Inhalt' },
	{ value: 'spoiler', label: 'Verrät die Handlung ohne Warnung' },
	{ value: 'other', label: 'Etwas anderes' }
];

export const RATING_REASONS: ReasonOption<RatingReportReason>[] = [
	{ value: 'unrelated', label: 'Hat nichts mit diesem Tausch zu tun' },
	{ value: 'retaliation', label: 'Rache nach einem Streit' },
	{ value: 'pressure', label: 'Wurde als Druckmittel benutzt' },
	{ value: 'mistake', label: 'Offensichtliches Versehen' },
	{ value: 'other', label: 'Etwas anderes' }
];

export function reasonLabel(reason: OpenReport['reason']): string {
	const options: ReasonOption<string>[] = [...COMMENT_REASONS, ...RATING_REASONS];
	return options.find((option) => option.value === reason)?.label ?? reason;
}
