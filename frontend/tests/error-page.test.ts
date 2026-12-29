import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ErrorPage from '../src/routes/+error.svelte';
import PageNotice from '#lib/components/ui/PageNotice.svelte';

const mocks = vi.hoisted(() => ({
	page: { status: 404, error: { message: 'Not Found' } },
	reload: vi.fn()
}));

vi.mock('$app/state', () => ({ page: mocks.page }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

function showError(status: number, message: string) {
	Object.assign(mocks.page, { status, error: { message } });
	return render(ErrorPage);
}

describe('error page', () => {
	beforeEach(() => vi.clearAllMocks());

	it('explains an unknown address', () => {
		const { container } = showError(404, 'Not Found');
		expect(document.title).toBe('Seite nicht gefunden – LILLY');
		expect(screen.getByText(/Unter dieser Adresse gibt es nichts\./)).toHaveTextContent(
			'Unter dieser Adresse gibt es nichts. Vielleicht ist der Link veraltet oder vertippt.'
		);
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
		expect(container).not.toHaveTextContent('Not Found');
	});

	it.each([400, 500, 503])('offers another attempt for status %s', async (status) => {
		vi.stubGlobal('location', { reload: mocks.reload });
		const { container } = showError(status, 'Internal Error');
		expect(document.title).toBe('Da ist etwas schiefgegangen – LILLY');
		expect(
			screen.getByText('LILLY konnte die Seite nicht anzeigen. Bitte versuche es erneut.')
		).toBeInTheDocument();
		expect(container).not.toHaveTextContent('Internal Error');
		await userEvent.click(screen.getByRole('button', { name: 'Seite neu laden' }));
		expect(mocks.reload).toHaveBeenCalledOnce();
		vi.unstubAllGlobals();
	});

	it.each([
		[404, 'Seite nicht gefunden'],
		[500, 'Da ist etwas schiefgegangen']
	])('has one heading and leads back into LILLY for status %s', (status, heading) => {
		showError(status, 'Error');
		expect(screen.getAllByRole('heading')).toEqual([
			screen.getByRole('heading', { level: 1, name: heading })
		]);
		expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/');
		expect(screen.getByRole('link', { name: 'Entdecken' })).toHaveAttribute('href', '/explore');
	});
});

describe('page for an error without layout', () => {
	const html = readFileSync('src/error.html', 'utf8');
	const page = new DOMParser().parseFromString(html, 'text/html');

	it('is German, needs no script and leads to the start page', () => {
		expect(page.documentElement.lang).toBe('de');
		expect(page.title).toBe('Da ist etwas schiefgegangen – LILLY');
		expect(page.querySelectorAll('h1')).toHaveLength(1);
		expect(page.querySelector('script')).toBeNull();
		expect(page.querySelector('a')?.getAttribute('href')).toBe('/');
		expect(html).toContain('prefers-color-scheme: dark');
	});

	it('does not show the English message', () => {
		expect(html).not.toContain('%sveltekit.error.message%');
	});
});

describe('PageNotice', () => {
	const notice = {
		heading: 'Heft nicht gefunden',
		text: 'Dieses Heft gibt es nicht.',
		testid: 'n'
	};

	it('is a heading with an explanation', () => {
		render(PageNotice, notice);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Heft nicht gefunden');
		expect(screen.getByTestId('n')).toHaveTextContent('Dieses Heft gibt es nicht.');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});

	it('announces a failure that can be repeated', async () => {
		const onretry = vi.fn();
		render(PageNotice, { ...notice, onretry });
		expect(screen.getByRole('alert')).toHaveTextContent('Dieses Heft gibt es nicht.');
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(onretry).toHaveBeenCalledOnce();
	});
});
