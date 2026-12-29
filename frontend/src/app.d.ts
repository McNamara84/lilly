// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/** Identifies the open layer that this history entry belongs to. */
			layer?: string;
		}
		// interface Platform {}
	}
}

export {};
