import { fetchSeriesIssues, type Issue } from '#lib/api/series.js';

export const featured = [
	{ slug: 'john-sinclair', name: 'Geisterjäger John Sinclair', genre: 'Grusel & Horror' },
	{ slug: 'maddrax', name: 'Maddrax', genre: 'Science-Fiction' }
] as const;

export type Preview = { first?: Issue; second?: Issue };

// Cover paths and issue IDs belong to the local catalogue and can change on reimport.
export function seriesPreviews(enabled: () => boolean = () => true) {
	const previews = $state<Record<string, Preview>>({});
	$effect(() => {
		if (!enabled()) return;
		for (const { slug } of featured) {
			void fetchSeriesIssues(slug, 1, 2)
				.then(({ data }) => {
					previews[slug] = {
						first: data.find((issue) => issue.issue_number === 1),
						second: data.find((issue) => issue.issue_number === 2)
					};
				})
				.catch(() => {
					// The series logo and catalogue link still work without a preview.
					previews[slug] = {};
				});
		}
	});
	return previews;
}
