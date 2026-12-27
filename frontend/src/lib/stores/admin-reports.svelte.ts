import { fetchOpenReports, type OpenReports } from '#lib/api/reports.js';

let reports = $state<OpenReports | null>(null);
let failed = $state(false);

/** Shared by the admin navigation, which shows the number, and the page with the decisions. */
export function getAdminReports() {
	return {
		get current() {
			return reports;
		},
		get failed() {
			return failed;
		},
		get count() {
			return reports?.total ?? 0;
		}
	};
}

export async function loadAdminReports(): Promise<void> {
	try {
		reports = await fetchOpenReports();
		failed = false;
	} catch {
		failed = true;
	}
}
