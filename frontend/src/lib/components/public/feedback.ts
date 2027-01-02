import { createContext } from 'svelte';
export const [getFeedback, setFeedback] = createContext<(returnFocus: HTMLButtonElement) => void>();
