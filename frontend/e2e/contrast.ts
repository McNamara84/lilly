import { expect, type Page } from '@playwright/test';
import { blend, contrastRatio, type Rgba } from '../test-support/contrast';

/** One box around the measured element. A gradient has several possible colours. */
interface Layer {
	colors: Rgba[];
	opacity: number;
}

interface Measured {
	kind: 'text' | 'field' | 'bar';
	name: string;
	/** From the page to the element itself. */
	layers: Layer[];
	/** The colours of the text, or of the border. */
	color: Rgba;
	large: boolean;
}

const WHITE: Rgba = [255, 255, 255, 1];
const LIMITS = { text: 4.5, field: 3, bar: 3 };

/** Every visible text, field and progress bar must stand out from what lies behind it. */
export async function expectReadable(page: Page): Promise<void> {
	// A button that becomes active again fades in. A change of the theme passes from element to
	// element, and each one starts its own transition when its parent is done.
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.every((animation) => animation.effect?.getComputedTiming().endTime === Infinity)
	);
	const measured = await page.evaluate(measure);
	expect(measured.filter(({ kind }) => kind === 'text').length).toBeGreaterThan(0);
	expect(measured.flatMap(describeProblem)).toEqual([]);
}

function describeProblem(element: Measured): string[] {
	const { kind, name, layers, color, large } = element;
	const limit = kind === 'text' && large ? 3 : LIMITS[kind];
	const pairs =
		kind === 'text'
			? paint(WHITE, layers, color)
			: paint(WHITE, layers.slice(0, -1), WHITE).flatMap(({ below }) =>
					layers.at(-1)!.colors.map((own) => {
						const area = blend(own, below);
						const border = blend(color, area);
						// A field is also visible by its area alone, an empty bar only by its border.
						const byArea = kind === 'field' && contrastRatio(area, below) >= limit;
						return { below, top: byArea ? area : border };
					})
				);
	const worst = pairs
		.map(({ top, below }) => ({ top, below, ratio: contrastRatio(top, below) }))
		.sort((a, b) => a.ratio - b.ratio)[0];
	return worst.ratio >= limit
		? []
		: [
				`${kind} ${name}: ${format(worst.top)} on ${format(worst.below)} is ${worst.ratio.toFixed(2)}, not ${limit}`
			];
}

/** Paints the boxes from the page to the element, and the text on top, once per possible colour. */
function paint(below: Rgba, [layer, ...inner]: Layer[], text: Rgba): { top: Rgba; below: Rgba }[] {
	if (!layer) return [{ top: blend(text, below), below }];
	const fade = (color: Rgba) => blend([color[0], color[1], color[2], layer.opacity], below);
	return layer.colors
		.flatMap((color) => paint(blend(color, below), inner, text))
		.map((result) => ({ top: fade(result.top), below: fade(result.below) }));
}

function format([red, green, blue]: Rgba): string {
	return `rgb(${[red, green, blue].map(Math.round).join(' ')})`;
}

/** Runs in the browser, so it must not use anything from outside. */
function measure(): Measured[] {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 1;
	const context = canvas.getContext('2d', { willReadFrequently: true })!;
	const known = new Map<string, Rgba>();
	/** Tailwind also creates `oklab()` and `color-mix()`. The browser converts them itself. */
	const toRgba = (color: string): Rgba => {
		let rgba = known.get(color);
		if (!rgba) {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = 'transparent';
			context.fillStyle = color;
			context.fillRect(0, 0, 1, 1);
			const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
			rgba = [red, green, blue, alpha / 255];
			known.set(color, rgba);
		}
		return rgba;
	};

	/** Decoration, switched-off elements and texts for screen readers need no contrast. */
	const isShown = (element: Element) => {
		const { width, height } = element.getBoundingClientRect();
		return (
			width > 1 &&
			height > 1 &&
			element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
			!element.closest('.sr-only, :disabled, [aria-disabled="true"], [aria-hidden="true"]')
		);
	};

	const pictures = [...document.querySelectorAll('img')].filter(isShown);
	const overlaps = (first: Element, second: Element) => {
		const [a, b] = [first.getBoundingClientRect(), second.getBoundingClientRect()];
		return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
	};

	/** Null if a picture lies behind the element, because its colours are unknown. */
	const layersOf = (element: Element): Layer[] | null => {
		const layers: Layer[] = [];
		let covered = false;
		for (let box: Element | null = element; box; box = box.parentElement) {
			const container = box;
			if (!covered && pictures.some((img) => container.contains(img) && overlaps(img, element)))
				return null;
			const style = getComputedStyle(box);
			const gradient = style.backgroundImage;
			if (!covered && gradient.includes('url(')) return null;
			const stops = gradient.match(/(?:rgba?|hsla?|oklab|oklch|color)\([^()]*\)/g) ?? [];
			const base = toRgba(style.backgroundColor);
			// The colour below a gradient shows through where the gradient is translucent.
			if (stops.length > 0) layers.unshift({ colors: [...new Set(stops)].map(toRgba), opacity: 1 });
			layers.unshift({ colors: [base], opacity: Number(style.opacity) });
			covered ||= base[3] === 1;
		}
		return layers;
	};

	const nameOf = (element: Element) => {
		const id = element.getAttribute('data-testid') ?? element.id;
		const text = element.textContent.replace(/\s+/g, ' ').trim().slice(0, 40);
		return `${element.tagName.toLowerCase()}${id && `[${id}]`} "${text}"`;
	};

	const result: Measured[] = [];
	const add = (kind: Measured['kind'], element: Element, color: string) => {
		const layers = layersOf(element);
		if (!layers) return;
		const { fontSize, fontWeight } = getComputedStyle(element);
		const size = parseFloat(fontSize);
		result.push({
			kind,
			name: nameOf(element),
			layers,
			color: toRgba(color),
			large: size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700)
		});
	};

	const fields =
		'textarea, select, input:not([type="checkbox"], [type="radio"], [type="file"], [type="hidden"])';
	for (const element of document.body.querySelectorAll('*')) {
		if (element.matches('script, style, option, optgroup, noscript') || !isShown(element)) continue;
		const style = getComputedStyle(element);
		const isField = element.matches(fields);
		const hasText = [...element.childNodes].some(
			(node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
		);
		if (isField || hasText) add('text', element, style.color);
		const border = parseFloat(style.borderTopWidth) > 0 ? style.borderTopColor : 'rgb(0 0 0 / 0)';
		if (isField) add('field', element, border);
		if (element.matches('[role="progressbar"]')) add('bar', element, border);
	}
	return result;
}
