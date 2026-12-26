import type { CDPSession, Page } from '@playwright/test';

/**
 * A simulated authenticator, like the fingerprint sensor of a phone or a laptop. Only Chromium can
 * simulate one, through its debugging protocol.
 */
export class VirtualAuthenticator {
	private constructor(
		private readonly client: CDPSession,
		private readonly authenticatorId: string
	) {}

	static async connect(page: Page): Promise<CDPSession> {
		const client = await page.context().newCDPSession(page);
		await client.send('WebAuthn.enable', { enableUI: false });
		return client;
	}

	/** `internal` acts like the unlock of a phone or laptop, `usb` like a security key. */
	static async add(
		client: CDPSession,
		transport: 'internal' | 'usb' = 'internal'
	): Promise<VirtualAuthenticator> {
		const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
			options: {
				protocol: 'ctap2',
				ctap2Version: 'ctap2_1',
				transport,
				hasResidentKey: true,
				hasUserVerification: true,
				isUserVerified: true,
				automaticPresenceSimulation: true
			}
		});
		return new VirtualAuthenticator(client, authenticatorId);
	}

	/** Whether the next request passes the fingerprint or PIN check. */
	async setUserVerified(isUserVerified: boolean): Promise<void> {
		await this.client.send('WebAuthn.setUserVerified', {
			authenticatorId: this.authenticatorId,
			isUserVerified
		});
	}

	/** An authenticator that nobody touches does not take part in a request. */
	async setTouched(enabled: boolean): Promise<void> {
		await this.client.send('WebAuthn.setAutomaticPresenceSimulation', {
			authenticatorId: this.authenticatorId,
			enabled
		});
	}

	async credentialCount(): Promise<number> {
		const { credentials } = await this.client.send('WebAuthn.getCredentials', {
			authenticatorId: this.authenticatorId
		});
		return credentials.length;
	}

	/** The device is lost, broken or out of reach. */
	async remove(): Promise<void> {
		await this.client.send('WebAuthn.removeVirtualAuthenticator', {
			authenticatorId: this.authenticatorId
		});
	}
}
