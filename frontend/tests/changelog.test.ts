import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatReleaseDate, parseReleases, releaseDay, releases } from '../src/lib/changelog';
import ReleaseNotes from '../src/lib/components/changelog/ReleaseNotes.svelte';

const release = (version: string, date: string, notes: string[] = []) => ({
	version,
	title: `Titel ${version}`,
	date,
	summary: `Zusammenfassung ${version}`,
	notes
});

describe('changelog data', () => {
	it('contains the initial alpha version with its release date', () => {
		expect(releases.at(-1)).toMatchObject({
			version: '1.0.0a',
			title: 'Initiale Alpha-Version',
			date: '2027-02-08'
		});
		expect(releases.every((entry) => entry.summary.length > 0)).toBe(true);
	});

	it('orders releases from newest to oldest', () => {
		const parsed = parseReleases([
			release('1.0.0', '2027-03-01'),
			release('1.2.0', '2027-05-01'),
			release('1.1.0', '2027-04-01')
		]);
		expect(parsed.map((entry) => entry.version)).toEqual(['1.2.0', '1.1.0', '1.0.0']);
	});

	it.each([undefined, null, 'text', {}])('treats %j as an empty changelog', (source) => {
		expect(parseReleases(source)).toEqual([]);
	});

	it('drops unusable entries and keeps the others', () => {
		const valid = release('1.0.0', '2027-03-01');
		const parsed = parseReleases([
			null,
			'text',
			{ ...valid, version: '' },
			{ ...valid, version: 'a', title: undefined },
			{ ...valid, version: 'b', summary: '  ' },
			{ ...valid, version: 'c', date: null },
			{ ...valid, version: 'd', date: '2027-02-30' },
			{ ...valid, version: 'e', date: '08.02.2027' },
			{ ...valid, version: 'f', date: '2027-13-01' },
			{ ...valid, notes: 'text' },
			{ ...valid, title: 'Doppelte Version' }
		]);
		expect(parsed).toEqual([valid]);
		expect(parseReleases([{ ...valid, notes: ['Neu', 1, ''] }])[0].notes).toEqual(['Neu']);
	});

	it('uses German dates and the calendar day in Germany', () => {
		expect(formatReleaseDate('2027-02-08')).toBe('8. Februar 2027');
		expect(releaseDay(new Date('2027-02-07T23:30:00Z'))).toBe('2027-02-08');
		expect(releaseDay(new Date('2027-02-07T22:30:00Z'))).toBe('2027-02-07');
	});
});

describe('ReleaseNotes', () => {
	it('marks a release as planned until its release date', async () => {
		const { rerender } = render(ReleaseNotes, { today: '2027-02-07' });
		const module = screen.getByRole('region', { name: 'Neuigkeiten' });
		expect(
			within(module).getByRole('heading', { name: 'Initiale Alpha-Version' })
		).toBeInTheDocument();
		expect(module).toHaveTextContent('Version 1.0.0a · geplant für den 8. Februar 2027');
		expect(within(module).getByText('8. Februar 2027')).toHaveAttribute('datetime', '2027-02-08');

		await rerender({ today: '2027-02-08' });
		expect(module).toHaveTextContent('Version 1.0.0a · veröffentlicht am 8. Februar 2027');
	});

	it('shows the latest release and keeps longer content closed', async () => {
		render(ReleaseNotes, {
			level: 3,
			today: '2027-06-01',
			releases: [release('1.1.0', '2027-04-01', ['Erste Neuerung']), release('1.0.0', '2027-03-01')]
		});
		expect(screen.getByRole('heading', { level: 3, name: 'Neuigkeiten' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 4, name: 'Titel 1.1.0' })).toBeVisible();
		expect(screen.getByText('Erste Neuerung')).not.toBeVisible();
		expect(screen.getByText('Titel 1.0.0')).not.toBeVisible();

		await userEvent.click(screen.getByText('Mehr zu Version 1.1.0'));
		expect(screen.getByText('Erste Neuerung')).toBeVisible();
		await userEvent.click(screen.getByText('Ältere Versionen (1)'));
		expect(screen.getByText('Titel 1.0.0')).toBeVisible();
		expect(screen.queryByText('Mehr zu Version 1.0.0')).not.toBeInTheDocument();
	});

	it('renders nothing without usable releases', () => {
		render(ReleaseNotes, { releases: [] });
		expect(screen.queryByTestId('release-notes')).not.toBeInTheDocument();
	});
});
