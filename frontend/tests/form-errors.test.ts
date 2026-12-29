import { afterEach, describe, expect, it } from 'vitest';
import { focusFirstInvalid } from '#lib/utils/form-errors.js';

describe('focusFirstInvalid', () => {
	afterEach(() => document.body.replaceChildren());

	function form(html: string): HTMLFormElement {
		const element = document.createElement('form');
		element.innerHTML = html;
		document.body.append(element);
		return element;
	}

	it('moves the focus to the first marked field', async () => {
		await focusFirstInvalid(
			form(
				'<input id="name"><input id="email" aria-invalid="true"><input id="password" aria-invalid="true">'
			)
		);
		expect(document.activeElement).toHaveAttribute('id', 'email');
	});

	it('leaves the focus alone without a marked field or a form', async () => {
		const element = form('<input id="name"><input id="email" aria-invalid="false">');
		element.querySelector<HTMLInputElement>('#name')!.focus();
		await focusFirstInvalid(element);
		await focusFirstInvalid(undefined);
		expect(document.activeElement).toHaveAttribute('id', 'name');
	});
});
