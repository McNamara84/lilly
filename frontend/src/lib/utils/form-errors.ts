import { tick } from 'svelte';

/** Lead to the first field with an error, which may be out of sight on a phone. */
export async function focusFirstInvalid(form: HTMLFormElement | undefined): Promise<void> {
	await tick();
	form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
