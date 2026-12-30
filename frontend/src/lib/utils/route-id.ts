/** The API refuses greater ids as invalid instead of answering that there is nothing. */
const MAX_ID = 2 ** 32 - 1;

/** Whether an id from the address can exist. */
export function isPossibleId(id: number): boolean {
	return Number.isInteger(id) && id > 0 && id <= MAX_ID;
}
