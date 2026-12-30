/** Rounded up, so that nobody tries again too early. */
export function waitingTime(seconds: number): string {
	const rounded = Math.ceil(seconds);
	if (rounded < 60) return rounded === 1 ? 'eine Sekunde' : `${rounded} Sekunden`;
	const minutes = Math.ceil(rounded / 60);
	if (minutes < 60) return minutes === 1 ? 'eine Minute' : `${minutes} Minuten`;
	const hours = Math.ceil(minutes / 60);
	return hours === 1 ? 'eine Stunde' : `${hours} Stunden`;
}

export function pleaseWait(seconds: number | undefined): string {
	return typeof seconds === 'number' && seconds > 0
		? `Bitte warte ${waitingTime(seconds)}.`
		: 'Bitte warte einen Moment.';
}
