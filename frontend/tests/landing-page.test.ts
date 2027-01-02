import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/svelte';
import Landing from '#lib/components/public/Landing.svelte';

const previews = vi.hoisted(() => vi.fn());
vi.mock('#lib/api/series.js', () => ({ fetchSeriesIssues: previews }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => '/' + path }));

describe('Public landing page', () => {
	it('states the release limits and uses the issue IDs and artwork of this catalogue', async () => {
		previews.mockImplementation(async (slug: string) => ({
			data: [
				{
					id: slug === 'maddrax' ? 26 : 37,
					issue_number: 1,
					title: 'Erstes Heft',
					cover_local_path: `/media/${slug}/1.jpg`
				},
				{ issue_number: 2, cover_local_path: `/media/${slug}/2.jpg` }
			]
		}));
		render(Landing);
		const hero = within(screen.getByTestId('public-home'));
		expect(hero.getByRole('heading', { level: 1 })).toHaveTextContent(
			'Heftromane sammeln und tauschen.'
		);
		expect(hero.getByRole('link', { name: /Alpha v1\.0\.0a/i })).toHaveAttribute('href', '/alpha');
		expect(hero.getByRole('link', { name: /Alpha ausprobieren/ })).toHaveAttribute(
			'href',
			'/register'
		);
		expect(screen.getByText('Spin-offs').closest('p')).toHaveTextContent(
			'nur die Hauptserien von Geisterjäger John Sinclair und Maddrax sammeln und tauschen'
		);
		expect(await hero.findByRole('link', { name: /John Sinclair, Heft 1/ })).toHaveAttribute(
			'href',
			'/issues/37'
		);
		expect(hero.getByRole('link', { name: /Maddrax, Heft 1/ })).toHaveAttribute(
			'href',
			'/issues/26'
		);
		const cards = screen.getAllByTestId('series-card');
		expect(cards.map((card) => card.getAttribute('href'))).toEqual([
			'/series/john-sinclair',
			'/series/maddrax'
		]);
		expect(cards[1].querySelector('img')).toHaveAttribute('src', '/media/maddrax/2.jpg');
	});
	it('keeps links to both series when the catalogue is offline', async () => {
		previews.mockReset().mockRejectedValue(new Error('offline'));
		render(Landing);
		await waitFor(() => expect(previews).toHaveBeenCalledTimes(2));
		const hero = within(screen.getByTestId('public-home'));
		expect(hero.getByRole('link', { name: 'Maddrax' })).toHaveAttribute('href', '/series/maddrax');
		expect(hero.getByRole('link', { name: 'Geisterjäger John Sinclair' })).toHaveAttribute(
			'href',
			'/series/john-sinclair'
		);
	});
});
