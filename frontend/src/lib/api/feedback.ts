import { refreshToken } from '#lib/api/auth.js';

export type FeedbackCategory = 'bug' | 'idea' | 'usability' | 'other';

export interface Feedback {
	/** Stays the same when a failed attempt is repeated, so nobody receives the message twice. */
	submission_id: string;
	message: string;
	category: FeedbackCategory | null;
	/** Pattern of the route such as `/series/[slug]`, never the address with its values. */
	route: string | null;
	app_version: string | null;
	contact_email: string | null;
	reply_to_account: boolean;
	/** Trap for automated submissions, always empty for people. */
	website: string;
}

export const MAX_FEEDBACK_CHARS = 4000;

export class FeedbackError extends Error {
	constructor(
		message: string,
		public readonly status?: number,
		public readonly fields?: Record<string, string>
	) {
		super(message);
		this.name = 'FeedbackError';
	}
}

async function post(feedback: Feedback): Promise<Response> {
	try {
		return await fetch('/api/v1/feedback', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			cache: 'no-store',
			body: JSON.stringify(feedback)
		});
	} catch {
		throw new FeedbackError(
			'LILLY ist gerade nicht erreichbar. Dein Text bleibt hier stehen. Bitte versuche es erneut, sobald du wieder online bist.'
		);
	}
}

export async function sendFeedback(feedback: Feedback): Promise<void> {
	let response = await post(feedback);
	if (response.status === 401) {
		// Writing can take longer than the short-lived session lasts.
		await refreshToken().catch(() => undefined);
		response = await post(feedback);
	}
	if (response.ok) return;
	const body = (await response.json().catch(() => null)) as {
		fields?: Record<string, string>;
		retry_after_seconds?: number;
	} | null;
	throw new FeedbackError(
		messageFor(response.status, body?.retry_after_seconds),
		response.status,
		body?.fields
	);
}

function messageFor(status: number, retryAfter?: number): string {
	switch (status) {
		case 400:
			return 'Bitte prüfe deine Eingaben.';
		case 401:
			return 'Deine Anmeldung ist abgelaufen. Melde dich in einem neuen Tab erneut an oder sende die Nachricht ohne Antwortwunsch.';
		case 429: {
			const minutes = Math.ceil((retryAfter ?? 60) / 60);
			return `Du hast schon mehrere Nachrichten gesendet. Bitte warte ${minutes === 1 ? 'eine Minute' : `${minutes} Minuten`}. Dein Text bleibt hier stehen.`;
		}
		default:
			return 'Dein Feedback konnte gerade nicht gesendet werden. Dein Text bleibt hier stehen. Bitte versuche es später erneut.';
	}
}
