interface Entry {
	href: string;
	state: App.PageState;
}

function entry(path: string, state: App.PageState = {}): Entry {
	return { href: new URL(path, 'http://localhost').href, state };
}

let current = $state.raw(entry('/'));
/** Each entry brings a new object, like in SvelteKit, also if the address stays the same. */
const url = $derived(new URL(current.href));

window.addEventListener('popstate', (event) => {
	current = event.state ?? entry('/');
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

/** Also stands in for `goto` in pages that keep their selection in the address. */
export function setTestURL(path: string) {
	const next = entry(path);
	history.replaceState(next, '');
	// Pages navigate in effects, which must not depend on the value that they set.
	current = next;
}

/** Stands in for `goto` where a test needs the history. */
export async function testGoto(
	path: string | URL,
	{ replace = false, state = {} }: { replace?: boolean; state?: App.PageState } = {}
): Promise<void> {
	// SvelteKit has to find the route first.
	await Promise.resolve();
	current = entry(String(path), state);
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
