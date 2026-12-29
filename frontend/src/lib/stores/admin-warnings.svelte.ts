import { fetchAdminWarnings, type AdminWarnings } from '#lib/api/admin.js';

let warnings = $state<AdminWarnings | null>(null);
let failed = $state(false);

/** Shared by the admin navigation, which shows the number, and the page with the details. */
export function getAdminWarnings() {
	return {
		get current() {
			return warnings;
		},
		get failed() {
			return failed;
		},
		get count() {
			return warnings
				? warnings.setup.length + warnings.feedback_deliveries.length + warnings.series.length
				: 0;
		}
	};
}

export async function loadAdminWarnings(): Promise<void> {
	try {
		warnings = await fetchAdminWarnings();
		failed = false;
	} catch {
		failed = true;
	}
}
