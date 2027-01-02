import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import PrivacyPage from '../src/routes/privacy/+page.svelte';

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

vi.mock('#lib/api/auth.js', () => ({
	fetchAuthOptions: vi.fn()
}));

describe('Privacy Page', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v1', url: '/privacy' },
			oauth: { google: true, github: true },
			passkeys: false
		});
	});

	it('renders the current policy version from the public auth options', async () => {
		render(PrivacyPage);

		expect(await screen.findByTestId('privacy-policy-version')).toHaveTextContent(
			'Version test-v1'
		);
	});

	it('falls back to a loading label when auth options cannot be fetched', async () => {
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockRejectedValue(new Error('Network failure'));

		render(PrivacyPage);

		expect(await screen.findByTestId('privacy-policy-version')).toHaveTextContent(
			'Version wird geladen'
		);
	});

	it('renders the page heading', () => {
		render(PrivacyPage);

		expect(screen.getByRole('heading', { name: /Datenschutzerklärung/i })).toBeInTheDocument();
	});

	it('explains what LILLY stores for passkeys and for how long', () => {
		render(PrivacyPage);

		expect(screen.getByText(/Biometrische Daten, PIN und der private Schlüssel/)).toBeVisible();
		expect(screen.getByText(/Sicherheitsereignisse werden nach 180 Tagen gelöscht/)).toBeVisible();
	});

	it('links the table of contents to the eleven sections', () => {
		render(PrivacyPage);
		const links = screen.getByRole('navigation', { name: 'Inhalt' }).querySelectorAll('a');
		expect(links).toHaveLength(11);
		links.forEach((link, i) => {
			expect(link.hash).toEqual('#abschnitt-' + (i + 1));
			expect(
				document.getElementById(link.hash.slice(1))?.querySelector('h2')?.textContent?.trim()
			).toEqual(link.textContent?.trim());
		});
	});
	it('renders all data protection sections', () => {
		render(PrivacyPage);

		expect(screen.getByRole('heading', { name: /1\. Verantwortlicher/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /2\. Erhobene Daten/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /3\. Zweck der Verarbeitung/ })).toBeInTheDocument();
		expect(
			screen.getByRole('heading', { name: /4\. Anmeldung mit Passkey, Google oder GitHub/ })
		).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /5\. Öffentliche Freigaben/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /6\. Rechtsgrundlage/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /7\. Speicherdauer/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /8\. Ihre Rechte/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /9\. Cookies/ })).toBeInTheDocument();
		expect(
			screen.getByRole('heading', { name: /10\. Empfänger und externe Dienste/ })
		).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /11\. Kontakt/ })).toBeInTheDocument();
	});

	it('names every recipient of personal data and rules out tracking', () => {
		render(PrivacyPage);

		expect(screen.getByText(/keine externen Analyse-, Werbe- oder Tracking-Dienste/)).toBeVisible();
		expect(screen.getByText(/E-Mail-Versand:/)).toHaveTextContent('Maildienst');
		expect(screen.getByText(/Erst wenn Sie den Anbieter auswählen/)).toBeVisible();
		expect(screen.getByText(/Katalogimport:/)).toHaveTextContent('keine Nutzerdaten');
	});

	it('explains what a shared list link reveals', () => {
		render(PrivacyPage);

		expect(screen.getByText(/über einen zufälligen Link geteilt/)).toHaveTextContent(
			'Notizen, Fotos, E-Mail-Adresse und übrige Sammlung werden nicht angezeigt.'
		);
	});

	it('explains that public collections also publish personal issue notes', () => {
		render(PrivacyPage);

		expect(screen.getByText(/standardmäßig privat/)).toBeInTheDocument();
		expect(screen.getByText(/persönlichen Heftnotizen öffentlich angezeigt/)).toBeInTheDocument();
	});

	it('mentions Argon2id password hashing', () => {
		render(PrivacyPage);

		expect(screen.getByText(/Argon2id/)).toBeInTheDocument();
	});

	it('mentions HttpOnly cookies', () => {
		render(PrivacyPage);

		expect(screen.getByText(/HttpOnly/)).toBeInTheDocument();
	});

	it('has a back link to registration', () => {
		render(PrivacyPage);

		const link = screen.getByRole('link', { name: /Zurück zur Registrierung/i });
		expect(link).toBeInTheDocument();
		expect(link).toHaveAttribute('href', '/register');
	});

	it('lists user rights', () => {
		render(PrivacyPage);

		expect(screen.getByText('Auskunft über Ihre gespeicherten Daten')).toBeInTheDocument();
		expect(screen.getByText(/Berichtigung/)).toBeInTheDocument();
		expect(screen.getByText(/Löschung Ihrer Daten/)).toBeInTheDocument();
		expect(screen.getByText(/Datenübertragbarkeit/)).toBeInTheDocument();
	});

	it('explains the private export, shared history and automatic expiry', () => {
		render(PrivacyPage);

		expect(screen.getByRole('link', { name: 'Persönliche Daten exportieren' })).toHaveAttribute(
			'href',
			'/account/data-export'
		);
		expect(screen.getByText(/Empfangene Nachrichten sind enthalten/)).toBeInTheDocument();
		expect(screen.getByText(/24 Stunden/)).toBeInTheDocument();
		expect(screen.getByText(/anonymisiert/)).toBeInTheDocument();
	});
});
