import { fetchSeries, fetchSeriesIssues, type Issue, type Series } from '#lib/api/series.js';
import featured from './alpha-series.json';

export { featured };
export type Preview = { series: Series; first?: Issue; second?: Issue };

// The release copy can use a short title. Match only the advertised titles, never a spin-off
// that starts with the same words. All links, issue IDs and logo paths come from the catalogue.
export function featureFor(name: string) {
	return featured.find(
		(item) => name === item.name || (item.subtitle && name === item.name + ' – ' + item.subtitle)
	);
}

export function featuredSeries(catalogue: Series[]) {
	return featured.flatMap((item) => {
		const series = catalogue.find((series) => featureFor(series.name) === item);
		return series ? [{ series, name: item.name }] : [];
	});
}

export function seriesPreviews(catalogue?: () => Series[]) {
	const previews = $state<Record<string, Preview>>({});
	$effect(() => {
		let active = true;
		function load(seriesList: Series[]) {
			if (!active) return;
			for (const { series, name } of featuredSeries(seriesList)) {
				previews[name] = { series };
				void fetchSeriesIssues(series.slug, 1, 2)
					.then(({ data }) => {
						if (!active) return;
						previews[name] = {
							series,
							first: data.find((issue) => issue.issue_number === 1),
							second: data.find((issue) => issue.issue_number === 2)
						};
					})
					.catch(() => {
						// Keep the catalogue link and logo if the first issues are unavailable.
					});
			}
		}
		const source = catalogue ? Promise.resolve(catalogue()) : fetchSeries();
		void source.then(load).catch(() => {
			// The static titles still lead to the series directory without a catalogue.
		});
		return () => {
			active = false;
		};
	});
	return previews;
}
