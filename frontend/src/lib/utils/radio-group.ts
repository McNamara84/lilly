/**
 * Arrow keys, Home and End for a `role="radiogroup"` that consists of buttons. They choose an option
 * and move the focus, as users know it from native radio buttons. The options themselves set
 * `tabindex`, so that Tab reaches only the chosen one.
 */
export function radioGroupKeys(group: HTMLElement): () => void {
	function handleKeydown(event: KeyboardEvent) {
		// Alt with an arrow key goes back or forward in the browser.
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const options = [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter(
			(option) => option.ariaDisabled !== 'true' && !option.hasAttribute('disabled')
		);
		const current = options.indexOf(event.target as HTMLElement);
		if (current === -1) return;
		const last = options.length - 1;
		const next = {
			ArrowRight: current === last ? 0 : current + 1,
			ArrowDown: current === last ? 0 : current + 1,
			ArrowLeft: current === 0 ? last : current - 1,
			ArrowUp: current === 0 ? last : current - 1,
			Home: 0,
			End: last
		}[event.key];
		if (next === undefined) return;
		event.preventDefault();
		options[next].click();
		options[next].focus();
	}

	group.addEventListener('keydown', handleKeydown);
	return () => group.removeEventListener('keydown', handleKeydown);
}
