import { SvelteURL } from 'svelte/reactivity';

const currentURL = new SvelteURL('http://localhost/');

/** Stands in for `page` from `$app/state`. */
export const testPage = {
	get url() {
		return currentURL;
	}
};

/** Also stands in for `goto` in pages that keep their selection in the address. */
export function setTestURL(path: string) {
	currentURL.href = new SvelteURL(path, 'http://localhost').href;
}
