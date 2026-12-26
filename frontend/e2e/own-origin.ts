import type { BrowserContext } from '@playwright/test';

/**
 * Record every request to another server and every Content-Security-Policy violation.
 * Viewing LILLY must not disclose a visitor's address to third parties (NFR-PRIV-005).
 * The returned list keeps growing while the context is open.
 */
export async function watchOwnOrigin(context: BrowserContext, baseURL: string): Promise<string[]> {
	const origin = new URL(baseURL).origin;
	const violations: string[] = [];
	context.on('request', (request) => {
		const url = new URL(request.url());
		if (url.protocol.startsWith('http') && url.origin !== origin) {
			violations.push(`request to ${request.url()}`);
		}
	});
	await context.exposeBinding('__lillyCspViolation', (_source, violation: string) => {
		violations.push(violation);
	});
	await context.addInitScript(() => {
		const report = (window as unknown as { __lillyCspViolation: (violation: string) => void })
			.__lillyCspViolation;
		document.addEventListener('securitypolicyviolation', (event) =>
			report(`${event.effectiveDirective} blocked ${event.blockedURI}`)
		);
	});
	return violations;
}
