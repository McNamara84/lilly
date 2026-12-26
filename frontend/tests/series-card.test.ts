import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import type { Series, SeriesLogo as Logo } from '../src/lib/api/series';
import { seriesMonogram } from '../src/lib/collection/monogram';
import SeriesCard from '../src/lib/components/collection/SeriesCard.svelte';
import SeriesLogo from '../src/lib/components/collection/SeriesLogo.svelte';
import { readingProgress } from './fixtures/reading';

const maddraxLogo: Logo = { asset_path: '/series-logos/maddrax.webp', backdrop: 'dark' };

function makeSeries(overrides: Partial<Series> = {}): Series {
	return {
		id: 1,
		name: 'Maddrax – Die dunkle Zukunft der Erde',
		slug: 'maddrax',
		publisher: 'Bastei Lübbe',
		genre: 'Science-Fiction',
		frequency: '14-tägig',
		total_issues: 699,
		status: 'running',
		active: true,
		source_url: null,
		logo: maddraxLogo,
		...overrides
	};
}

describe('seriesMonogram', () => {
	it.each([
		['Maddrax – Die dunkle Zukunft der Erde', 'M'],
		['Geisterjäger John Sinclair', 'GJS'],
		['Das Volk der Tiefe', 'VT'],
		['2012 – Jahr der Apokalypse', '2012'],
		['Perry Rhodan-Mission SOL 2', 'PRM'],
		['élan', 'É'],
		['Die', 'D'],
		['–', '']
	])('shortens "%s" to "%s"', (name, monogram) => {
		expect(seriesMonogram(name)).toBe(monogram);
	});
});

describe('SeriesLogo', () => {
	it('shows the monogram until the decorative logo has loaded', async () => {
		render(SeriesLogo, { props: { series_name: 'Maddrax', logo: maddraxLogo } });
		const image = screen.getByTestId('series-logo-image');

		expect(image).toHaveAttribute('src', '/series-logos/maddrax.webp');
		expect(image).toHaveAttribute('alt', '');
		expect(image).toHaveClass('object-contain', 'opacity-0');
		expect(screen.getByTestId('series-monogram')).toHaveTextContent('M');

		await fireEvent.load(image);

		expect(image).not.toHaveClass('opacity-0');
		expect(screen.queryByTestId('series-monogram')).not.toBeInTheDocument();
		expect(screen.getByTestId('series-logo')).toHaveAttribute('aria-hidden', 'true');
	});

	it('replaces a broken logo with the monogram on an unchanged stage', async () => {
		render(SeriesLogo, { props: { series_name: 'Maddrax', logo: maddraxLogo } });
		const stage = screen.getByTestId('series-logo');
		const before = [stage.className, stage.getAttribute('style')];

		await fireEvent.error(screen.getByTestId('series-logo-image'));

		expect(screen.queryByTestId('series-logo-image')).not.toBeInTheDocument();
		expect(screen.getByTestId('series-monogram')).toHaveTextContent('M');
		expect([stage.className, stage.getAttribute('style')]).toEqual(before);
	});

	it.each([null, undefined])('shows the monogram without a logo (%s)', (logo) => {
		render(SeriesLogo, { props: { series_name: 'Perry Rhodan', logo } });

		expect(screen.queryByTestId('series-logo-image')).not.toBeInTheDocument();
		expect(screen.getByTestId('series-monogram')).toHaveTextContent('PR');
	});

	it.each([
		['dark', 'rgb(0, 0, 0)'],
		['light', 'rgb(255, 255, 255)']
	] as const)('uses the configured %s backdrop in every theme', (backdrop, background) => {
		render(SeriesLogo, {
			props: { series_name: 'Maddrax', logo: { ...maddraxLogo, backdrop } }
		});

		expect(screen.getByTestId('series-logo')).toHaveStyle({ background });
	});
});

describe('SeriesCard', () => {
	it('keeps name, total, status and progress readable next to the logo', async () => {
		const series = makeSeries();
		const onselect = vi.fn();
		render(SeriesCard, { props: { series, progress: readingProgress(), onselect } });

		const card = screen.getByRole('button', {
			name: 'Maddrax – Die dunkle Zukunft der Erde 699 Hefte Laufend 1 von 4 gelesen (25.0%)'
		});
		await userEvent.tab();
		expect(card).toHaveFocus();
		await userEvent.keyboard('{Enter}');

		expect(onselect).toHaveBeenCalledExactlyOnceWith(series);
	});

	it.each([
		['completed', 'Abgeschlossen'],
		['cancelled', 'Eingestellt']
	])('labels the status %s as %s', (status, label) => {
		render(SeriesCard, { props: { series: makeSeries({ status }), onselect: vi.fn() } });

		expect(screen.getByTestId('series-card-status')).toHaveTextContent(label);
	});

	it('omits unknown totals, statuses and progress', () => {
		render(SeriesCard, {
			props: {
				series: makeSeries({ total_issues: null, status: 'unexpected' }),
				onselect: vi.fn()
			}
		});

		expect(screen.queryByText(/Hefte/)).not.toBeInTheDocument();
		expect(screen.queryByTestId('series-card-status')).not.toBeInTheDocument();
		expect(screen.queryByTestId('series-card-reading')).not.toBeInTheDocument();
	});
});
