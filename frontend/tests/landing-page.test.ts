import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/svelte';
import Landing from '#lib/components/public/Landing.svelte';

const { previews, catalogue } = vi.hoisted(() => ({ previews: vi.fn(), catalogue: vi.fn() }));
vi.mock('#lib/api/series.js', () => ({ fetchSeriesIssues: previews, fetchSeries: catalogue }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => '/' + path }));

describe('Public landing page', () => {
	beforeEach(() => {
		previews.mockReset();
		catalogue.mockReset().mockResolvedValue([
			{ slug: 'extra', name: 'Maddrax – Miniserie' },
			{
				slug: 'science',
				name: 'Maddrax – Die dunkle Zukunft der Erde',
				logo: { asset_path: '/logos/science.webp' }
			},
			{ slug: 'horror', name: 'Geisterjäger John Sinclair' }
		]);
	});
	it('states the release limits and uses the issue IDs and artwork of this catalogue', async () => {
		previews.mockImplementation(async (slug: string) => ({
			data: [
				{
					id: slug === 'science' ? 26 : 37,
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
		expect(previews.mock.calls).toEqual([
			['horror', 1, 2],
			['science', 1, 2]
		]);
		const cards = screen.getAllByTestId('series-card');
		expect(cards.map((card) => card.getAttribute('href'))).toEqual([
			'/series/horror',
			'/series/science'
		]);
		const motif = cards[1].querySelector('img')!;
		expect(motif).toHaveAttribute('src', '/media/science/2.jpg');
		const cover = hero.getByRole('link', { name: /Maddrax, Heft 1/ });
		await fireEvent.error(cover.querySelector('img')!);
		await fireEvent.error(motif);
		expect(cover.querySelector('img')).toHaveAttribute('src', '/logos/science.webp');
		expect(cover).toHaveAttribute('href', '/issues/26');
		expect(motif).not.toBeInTheDocument();
		expect(cards[1]).toHaveAttribute('href', '/series/science');
	});
	it('keeps catalogue links and the supplied logo if the issue preview fails', async () => {
		previews.mockRejectedValue(new Error('offline'));
		render(Landing);
		await waitFor(() => expect(previews).toHaveBeenCalledTimes(2));
		const hero = within(screen.getByTestId('public-home'));
		const link = hero.getByRole('link', { name: 'Maddrax' });
		expect(link).toHaveAttribute('href', '/series/science');
		expect(link.querySelector('img')).toHaveAttribute('src', '/logos/science.webp');
		expect(hero.getByRole('link', { name: 'Geisterjäger John Sinclair' })).toHaveAttribute(
			'href',
			'/series/horror'
		);
	});

	it('does not request issue previews if the reader leaves before the catalogue arrives', async () => {
		const pending = Promise.withResolvers<{ name: string; slug: string }[]>();
		catalogue.mockReturnValue(pending.promise);
		const page = render(Landing);
		expect(catalogue).toHaveBeenCalledOnce();
		page.unmount();
		pending.resolve([{ name: 'Maddrax', slug: 'science' }]);
		await pending.promise;
		expect(previews).not.toHaveBeenCalled();
	});

	it('keeps the advertised titles and a safe route when the catalogue is unavailable', async () => {
		catalogue.mockRejectedValue(new Error('offline'));
		render(Landing);
		await waitFor(() => expect(catalogue).toHaveBeenCalledOnce());
		expect(previews).not.toHaveBeenCalled();
		const hero = within(screen.getByTestId('public-home'));
		expect(hero.getByRole('link', { name: 'Maddrax' })).toHaveAttribute('href', '/series');
		expect(
			screen.getAllByTestId('series-card').every((card) => card.getAttribute('href') === '/series')
		).toBe(true);
	});
});
