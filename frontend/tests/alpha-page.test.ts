import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import AlphaPage from '../src/routes/alpha/+page.svelte';

const { auth, feedback } = vi.hoisted(() => ({
	auth: { isAuthenticated: false },
	feedback: vi.fn()
}));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => auth }));
vi.mock('#lib/components/public/feedback.js', () => ({ getFeedback: () => feedback }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => '/' + path }));

describe('Alpha overview', () => {
	beforeEach(() => {
		auth.isAuthenticated = false;
		feedback.mockClear();
	});

	it('explains the release limits before offering registration and the catalogue', () => {
		render(AlphaPage);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Was kann LILLY schon?');
		expect(screen.getByText('Hauptserien').closest('p')).toHaveTextContent(
			'In v1.0.0a kannst du nur die Hauptserien von Geisterjäger John Sinclair und Maddrax sammeln und tauschen. Spin-offs und Miniserien sind noch nicht dabei.'
		);
		expect(screen.getByRole('link', { name: 'Alpha ausprobieren' })).toHaveAttribute(
			'href',
			'/register'
		);
		expect(screen.getByRole('link', { name: 'Serien ansehen' })).toHaveAttribute('href', '/series');
	});

	it('takes members straight to their collection and passes the opener to the feedback dialog', async () => {
		auth.isAuthenticated = true;
		render(AlphaPage);
		expect(screen.getByRole('link', { name: 'Zur Sammlung' })).toHaveAttribute(
			'href',
			'/collection'
		);
		expect(screen.queryByRole('link', { name: 'Alpha ausprobieren' })).toBeNull();
		const button = screen.getByRole('button', { name: 'Feedback geben' });
		await userEvent.click(button);
		expect(feedback).toHaveBeenCalledWith(button);
	});
});
