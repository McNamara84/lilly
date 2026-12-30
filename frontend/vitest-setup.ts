import '@testing-library/jest-dom/vitest';
import { stubDialogs } from './tests/fixtures/dialog';

stubDialogs();

// jsdom has no layout and therefore cannot scroll.
Element.prototype.scrollIntoView ??= () => {};

// jsdom does not measure either. Tests that need a size replace this.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};
