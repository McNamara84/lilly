import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/svelte';
import { pressBack, setTestURL, testGoto, testPage } from '../test-support/navigation.svelte.js';
import HistoryLayer from './fixtures/HistoryLayer.svelte';
import { settle } from './fixtures/reading';

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

const mockGoto = vi.hoisted(() => vi.fn());

vi.mock('$app/navigation', () => ({ goto: mockGoto }));

describe('history layer', () => {
	const onback = vi.fn();
	const goBack = vi.spyOn(history, 'back');

	function openPage() {
		return render(HistoryLayer, { props: { onback } }).component;
	}

	beforeEach(() => {
		vi.clearAllMocks();
		mockGoto.mockImplementation(testGoto);
		setTestURL('/collection?status=owned');
	});

	it('adds an own entry for the current address', async () => {
		const layer = openPage();
		await layer.enter();
		expect(mockGoto).toHaveBeenCalledExactlyOnceWith(testPage.url.href, {
			shallow: true,
			state: { layer: expect.stringMatching(/.+/) }
		});
		const first = testPage.state.layer;
		expect(first).toBe(mockGoto.mock.calls[0][1].state.layer);

		await layer.leave();
		await layer.enter();
		// Entries survive a reload, and an old one must not look like the current one.
		expect(testPage.state.layer).not.toBe(first);
	});

	it('reports going back once', async () => {
		const layer = openPage();
		await layer.enter();
		await pressBack();
		await vi.waitFor(() => expect(onback).toHaveBeenCalledOnce());
		await layer.leave();
		expect(goBack).toHaveBeenCalledOnce();
		expect(onback).toHaveBeenCalledOnce();
	});

	it('goes back itself without a report', async () => {
		const layer = openPage();
		await layer.enter();
		await layer.leave();
		expect(testPage.state.layer).toBeUndefined();
		await layer.leave();
		await settle();
		expect(goBack).toHaveBeenCalledOnce();
		expect(onback).not.toHaveBeenCalled();
	});

	it('leaves another page in the history alone', async () => {
		const view = render(HistoryLayer, { props: { onback } });
		await view.component.enter();
		await testGoto('/issues/42');
		view.unmount();
		await view.component.leave();
		expect(goBack).not.toHaveBeenCalled();
		expect(testPage.url.pathname).toBe('/issues/42');
		expect(onback).not.toHaveBeenCalled();
	});

	it('waits until the last entry has gone before it adds the next', async () => {
		const layer = openPage();
		await layer.enter();
		const first = testPage.state.layer;
		void layer.leave();
		await layer.enter();
		expect(testPage.state.layer).toBeTruthy();
		expect(testPage.state.layer).not.toBe(first);
		await settle();
		expect(testPage.state.layer).toBeTruthy();
		expect(onback).not.toHaveBeenCalled();
	});

	it('does not leave an entry behind when it is closed while it opens', async () => {
		const layer = openPage();
		void layer.enter();
		await layer.leave();
		await settle();
		expect(testPage.state.layer).toBeUndefined();
		expect(onback).not.toHaveBeenCalled();
	});

	it('does nothing when the entry could not be added', async () => {
		mockGoto.mockRejectedValue(new Error('Navigation failed'));
		const layer = openPage();
		await layer.enter();
		await layer.leave();
		expect(goBack).not.toHaveBeenCalled();
		expect(onback).not.toHaveBeenCalled();
	});
});
