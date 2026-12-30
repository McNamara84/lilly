<script lang="ts">
	/** A text of the importer. It stays in English, because it names pages and fields of the source. */
	let { text, testid }: { text: string; testid?: string } = $props();
</script>

Technische Details: <span lang="en" data-testid={testid}>{text}</span>
