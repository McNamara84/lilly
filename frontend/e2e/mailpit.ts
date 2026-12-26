import { expect, type APIRequestContext } from '@playwright/test';
import type { PlaywrightWorkerArgs } from '@playwright/test';

type MailpitAddress = { Address: string };
type MailpitMessageSummary = {
	ID: string;
	Subject: string;
	To: MailpitAddress[];
};
type MailpitMessages = { messages: MailpitMessageSummary[] };
export type MailpitMessage = MailpitMessageSummary & { HTML: string };

export const VERIFICATION_SUBJECT = 'Bestätige deine E-Mail-Adresse – LILLY';

export async function mailpitContext(
	playwright: PlaywrightWorkerArgs['playwright']
): Promise<APIRequestContext> {
	return playwright.request.newContext({
		baseURL: process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025'
	});
}

export async function waitForMail(
	mailpit: APIRequestContext,
	recipient: string,
	subject: string
): Promise<MailpitMessage> {
	let messageId: string | undefined;
	await expect
		.poll(
			async () => {
				const response = await mailpit.get('/api/v1/messages?limit=200');
				if (!response.ok()) return undefined;
				const mailbox = (await response.json()) as MailpitMessages;
				messageId = mailbox.messages.find(
					(message) =>
						message.Subject === subject &&
						message.To.some((address) => address.Address === recipient)
				)?.ID;
				return messageId;
			},
			{ timeout: 15_000, intervals: [100, 250, 500, 1_000] }
		)
		.toBeTruthy();

	const response = await mailpit.get(`/api/v1/message/${messageId}`);
	expect(response.ok()).toBe(true);
	return (await response.json()) as MailpitMessage;
}

export function linkFromMail(message: MailpitMessage, route: string): string {
	const hrefs = [...message.HTML.matchAll(/href="([^"]+)"/g)].map((match) =>
		match[1].replaceAll('&amp;', '&')
	);
	const link = hrefs.find((href) => new URL(href).pathname === route);
	expect(link).toBeTruthy();
	return link!;
}

/** Follow the verification link of a new account without leaving the current page. */
export async function verifyAddress(
	mailpit: APIRequestContext,
	request: APIRequestContext,
	email: string
): Promise<void> {
	const mail = await waitForMail(mailpit, email, VERIFICATION_SUBJECT);
	const url = new URL(linkFromMail(mail, '/api/v1/auth/verify'));
	const response = await request.get(`${url.pathname}${url.search}`, { maxRedirects: 0 });
	expect(response.status()).toBe(303);
}
