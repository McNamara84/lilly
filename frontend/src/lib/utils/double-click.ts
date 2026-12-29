/** The usual limit of operating systems for a double click. */
const DOUBLE_CLICK_MS = 500;
/** A finger does not hit the same spot twice. */
const DOUBLE_CLICK_PX = 16;

let last: { x: number; y: number; time: number } | null = null;
let dialogChanged = false;

function handleClick(event: MouseEvent) {
	// The time of the click itself, because a busy page may handle the second one much later.
	const time = event.timeStamp;
	if (
		dialogChanged &&
		last &&
		time - last.time < DOUBLE_CLICK_MS &&
		Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_CLICK_PX
	) {
		event.preventDefault();
		event.stopImmediatePropagation();
	} else if (event.type === 'click') {
		dialogChanged = false;
		// Clicks of the keyboard have no position. They follow the focus and hit what the user expects.
		const { clientX: x, clientY: y } = event;
		last = event.detail > 0 && (x || y) ? { x, y, time } : null;
	}
}

if (typeof window !== 'undefined') {
	// Before the click, pressing the mouse button would move the focus.
	window.addEventListener('mousedown', handleClick, true);
	window.addEventListener('click', handleClick, true);
}

/**
 * Attachment for dialogs. The second click of a double click hits neither what lies behind a dialog
 * that the first one closed nor a dialog that the first one opened.
 */
export function absorbDoubleClick(): () => void {
	dialogChanged = true;
	return () => {
		dialogChanged = true;
	};
}
