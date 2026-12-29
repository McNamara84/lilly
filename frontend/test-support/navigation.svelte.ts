interface Entry {
	href: string;
	state: App.PageState;
	/** Counts the calls of `setTestURL`. */
	start: number;
	/** Shallow entries and replaced ones share the number of the page that they started from. */
	navigation: number;
}

let start = 0;

function entry(path: string, state: App.PageState = {}, navigation = 0): Entry {
	return { href: new URL(path, 'http://localhost').href, state, start, navigation };
}

let current = $state.raw(entry('/'));
let rendered = '';
/** Each entry brings a new object, like in SvelteKit, also if the address stays the same. */
const url = $derived(new URL(current.href));

window.addEventListener('popstate', (event) => {
	const target: Entry | null = event.state;
	if (target?.start === start) {
		// SvelteKit takes entries with the same number for the same page and does not load it.
		if (target.navigation !== current.navigation) rendered = target.href;
		current = target;
	}
	// A page of the last test was still going back.
	else history.replaceState(current, '');
});

/** Stands in for `page` from `$app/state`. */
export const testPage = {
	get url() {
		return url;
	},
	get state() {
		return current.state;
	}
};

/** The address of the page on the screen, which is not always the one in the address bar. */
export function renderedAddress(): string {
	return rendered;
}

/** Also stands in for `goto` in pages that keep their selection in the address. */
export function setTestURL(path: string) {
	start++;
	const next = entry(path);
	history.replaceState(next, '');
	// Pages navigate in effects, which must not depend on the value that they set.
	current = next;
	rendered = next.href;
}

/** Stands in for `goto` where a test needs the history. */
export async function testGoto(
	path: string | URL,
	{
		replace = false,
		shallow = false,
		state = {}
	}: { replace?: boolean; shallow?: boolean; state?: App.PageState } = {}
): Promise<void> {
	// SvelteKit has to find the route first.
	await Promise.resolve();
	current = entry(String(path), state, current.navigation + (replace || shallow ? 0 : 1));
	if (!shallow) rendered = current.href;
	if (replace) history.replaceState(current, '');
	else history.pushState(current, '');
}

/** Resolves once the page has the previous entry. */
export function pressBack(): Promise<void> {
	return new Promise((resolve) => {
		window.addEventListener('popstate', () => resolve(), { once: true });
		history.back();
	});
}
