import { afterEach, describe, expect, it, vi } from 'vitest';
import * as accountErasure from '#lib/api/account-erasure.js';
import * as admin from '#lib/api/admin.js';
import * as auth from '#lib/api/auth.js';
import * as collection from '#lib/api/collection.js';
import * as transfer from '#lib/api/collection-transfer.js';
import * as community from '#lib/api/community.js';
import * as feedback from '#lib/api/feedback.js';
import * as listShares from '#lib/api/list-shares.js';
import * as media from '#lib/api/media.js';
import * as messages from '#lib/api/messages.js';
import * as notifications from '#lib/api/notifications.js';
import * as novelReviews from '#lib/api/novel-reviews.js';
import * as passkeys from '#lib/api/passkeys.js';
import * as profile from '#lib/api/profile.js';
import * as reading from '#lib/api/reading.js';
import * as reports from '#lib/api/reports.js';
import * as series from '#lib/api/series.js';
import * as trades from '#lib/api/trades.js';
import * as twoFactor from '#lib/api/two-factor.js';
import { ApiError, UserError } from '#lib/errors/index.js';

/** One request of every client, and both kinds of request where it treats their answers apart. */
const clients: [string, () => Promise<unknown>][] = [
	['account erasure', () => accountErasure.fetchAccountDeletionStatus()],
	['admin', () => admin.fetchImportJob(1)],
	['admin without an answer', () => admin.cancelOneSidedTrade(1)],
	['auth', () => auth.fetchMe()],
	['auth without an answer', () => auth.logout()],
	['collection', () => collection.fetchCollection()],
	['collection without an answer', () => collection.deleteCollectionEntry(1)],
	['community', () => community.fetchCommunityStatistics()],
	['list shares', () => listShares.fetchListShares()],
	['photos', () => media.fetchCollectionPhotos(1)],
	['photo policy', () => media.fetchPhotoPolicy()],
	['photo without an answer', () => media.deleteCollectionPhoto(1, 2)],
	['messages', () => messages.fetchMessages(1)],
	['messages without an answer', () => messages.markThreadRead(1, 2)],
	['notifications', () => notifications.fetchNotifications()],
	['novel reviews', () => novelReviews.fetchNovelRating(1, false)],
	['profile', () => profile.fetchPublicProfile(1)],
	['profile without an answer', () => profile.deleteAvatar()],
	['reading', () => reading.fetchReadingStatus(1)],
	['series', () => series.fetchIssue(1)],
	['trades', () => trades.fetchTrade(1)],
	['trades without an answer', () => trades.deleteWantedEntry(1)]
];
/** These have texts for what the person was doing. */
const clientsWithOwnTexts: [string, () => Promise<unknown>][] = [
	['transfer', () => transfer.fetchPersonalExport('1')],
	[
		'feedback',
		() =>
			feedback.sendFeedback({
				submission_id: '1',
				message: 'Hallo',
				category: null,
				route: null,
				app_version: null,
				contact_email: null,
				reply_to_account: false,
				website: ''
			})
	],
	['passkeys', () => passkeys.fetchPasskeys()],
	['reports', () => reports.fetchOpenReports()],
	['two-factor', () => twoFactor.fetchTwoFactorStatus()]
];
const RAW_TEXT = /Resource not found|unexpected error|Bad Gateway/i;

afterEach(() => vi.unstubAllGlobals());

function answerWith(status: number, body: string): void {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(body, { status }))
	);
}

async function failure(call: () => Promise<unknown>): Promise<Error> {
	return call().then(
		() => {
			throw new Error('The request must fail');
		},
		(cause: Error) => cause
	);
}

describe('errors of the API clients', () => {
	it.each(clients)('%s: keeps status and code', async (_, call) => {
		answerWith(404, JSON.stringify({ error: 'Resource not found', code: 'not_found' }));
		const error = await failure(call);
		expect(error).toBeInstanceOf(ApiError);
		expect(error).toMatchObject({ status: 404, code: 'not_found' });
	});

	it.each([...clients, ...clientsWithOwnTexts])(
		'%s: never carries the text of the server',
		async (_, call) => {
			for (const [status, body] of [
				[404, JSON.stringify({ error: 'Resource not found', code: 'not_found' })],
				[502, '<h1>Bad Gateway</h1>']
			] as const) {
				answerWith(status, body);
				const error = await failure(call);
				expect(error).toBeInstanceOf(UserError);
				expect(error.message).not.toMatch(RAW_TEXT);
			}
		}
	);
});
