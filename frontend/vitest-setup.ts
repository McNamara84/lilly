import '@testing-library/jest-dom/vitest';

// jsdom has no layout and therefore cannot scroll.
Element.prototype.scrollIntoView ??= () => {};
