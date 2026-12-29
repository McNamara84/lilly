import { expect, type APIRequestContext } from '@playwright/test';

/**
 * Cancels a trade that a test left open. Members cannot do that after the first confirmation, but
 * the worker account is also an administrator.
 */
export async function cancelOpenTrade(request: APIRequestContext, tradeId: number) {
	const response = await request.post(`/api/v1/me/trades/${tradeId}/cancel`);
	if (response.status() === 409 && (await response.json()).code === 'trade_receipt_confirmed') {
		await expect
			.soft(await request.post(`/api/v1/admin/trades/${tradeId}/cancel`), 'admin cancellation')
			.toBeOK();
		return;
	}
	// Report cleanup failures without replacing the original test error.
	await expect.soft(response).toBeOK();
}
