import { apiFetch } from '#lib/api/session.js';
import type { Trade } from '#lib/api/trades.js';

const API_BASE = '/api/v1';

export const MAX_REPORT_NOTE_CHARS = 500;

export type CommentReportReason =
	'insult' | 'spam' | 'personal_data' | 'illegal' | 'spoiler' | 'other';
export type RatingReportReason = 'unrelated' | 'retaliation' | 'pressure' | 'mistake' | 'other';

export interface OpenReport {
	id: number;
	reason: CommentReportReason | RatingReportReason;
	/** Plain text; never render it as markup. */
	note: string | null;
	/** UTC without a time zone suffix. */
	created_at: string;
	/** The content differs from what was reported. */
	content_changed: boolean;
}

export interface ReportedComment {
	kind: 'novel_comment';
	comment_id: number;
	novel_id: number;
	novel_title: string;
	/** An issue with this novel, preferably of the main edition. */
	issue_id: number;
	issue_number: number;
	series_name: string;
	/** Plain text; null once the author deleted the comment. */
	text: string | null;
	hidden: boolean;
}

export interface ReportedRating {
	kind: 'trade_rating';
	trade_id: number;
	trade_status: Trade['status'];
	/** UTC without a time zone suffix. */
	trade_completed_at: string | null;
	rated_name: string;
	rater_name: string;
	/** Null once the rating was withdrawn. */
	scores: { reliability: number; condition_accuracy: number } | null;
}

export interface ReportedEntry {
	content: ReportedComment | ReportedRating;
	/** Oldest first, never empty. A decision about one of them closes all. */
	reports: OpenReport[];
}

export interface OpenReports {
	total: number;
	entries: ReportedEntry[];
}

export class ReportError extends Error {
	constructor(
		message: string,
		public readonly code: string | null = null
	) {
		super(message);
		this.name = 'ReportError';
	}
}

async function send(path: string, method = 'GET', body?: unknown): Promise<Response> {
	let response: Response;
	try {
		response = await apiFetch(`${API_BASE}${path}`, {
			method,
			credentials: 'same-origin',
			...(body === undefined
				? {}
				: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
		});
	} catch {
		throw new ReportError('LILLY ist gerade nicht erreichbar. Bitte versuche es erneut.');
	}
	if (response.ok) return response;
	const error = (await response.json().catch(() => null)) as {
		code?: string;
		retry_after_seconds?: number;
	} | null;
	const code = error?.code ?? null;
	throw new ReportError(messageFor(response.status, code, error?.retry_after_seconds), code);
}

function messageFor(status: number, code: string | null, retryAfter?: number): string {
	switch (code) {
		case 'already_reported':
			return 'Du hast das schon gemeldet. Deine Meldung wird noch geprüft.';
		case 'report_closed':
			return 'Diese Meldung ist schon abgeschlossen.';
		case 'reported_content_gone':
			return 'Der gemeldete Inhalt wurde inzwischen gelöscht.';
	}
	switch (status) {
		case 401:
			return 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.';
		case 404:
			return 'Diesen Inhalt gibt es nicht mehr.';
		case 429: {
			const minutes = Math.ceil((retryAfter ?? 60) / 60);
			return `Du hast schon viele Meldungen gesendet. Bitte warte ${minutes === 1 ? 'eine Minute' : `${minutes} Minuten`}.`;
		}
		default:
			return 'Das hat gerade nicht funktioniert. Bitte versuche es später erneut.';
	}
}

export async function reportComment(
	commentId: number,
	reason: CommentReportReason,
	note: string | null
): Promise<void> {
	await send(`/novel-comments/${commentId}/reports`, 'POST', { reason, note });
}

/** Report the rating that the signed-in member received for a trade. */
export async function reportReceivedRating(
	tradeId: number,
	reason: RatingReportReason,
	note: string | null
): Promise<Trade> {
	return (await send(`/me/trades/${tradeId}/rating/reports`, 'POST', { reason, note })).json();
}

export async function fetchOpenReports(): Promise<OpenReports> {
	return (await send('/admin/reports')).json();
}

/** Admins only: delete the reported content and close all reports about it. */
export async function removeReportedContent(reportId: number): Promise<void> {
	await send(`/admin/reports/${reportId}/remove-content`, 'POST');
}

/** Admins only: keep the reported content and close all reports about it. */
export async function dismissReport(reportId: number): Promise<void> {
	await send(`/admin/reports/${reportId}/dismiss`, 'POST');
}
