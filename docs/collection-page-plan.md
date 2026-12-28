# Umsetzungsplan: „Meine Sammlung“

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Ziel:** Mitglieder erreichen auf `/collection` jeden Eintrag, filtern ohne Störungen auch auf dem Handy und sehen auf Karten und nach der Synchronisierung den richtigen Stand.

**Architektur:** Ein neues Modul lädt die Sammlung seitenweise, hält die geladenen Zeilen und erneuert sie im Hintergrund, ohne die Liste zu leeren. Nachladen, Speichern und Synchronisierung nutzen dieselbe Erneuerung. Filterleiste, Karte und Suche werden an ihrer jetzigen Stelle korrigiert. Schema und API ändern sich nicht.

**Technik:** Svelte 5 (Runes), SvelteKit 3, Tailwind 4, Vitest, Playwright, Rust/Axum, SQLx, MariaDB 13.1.2

**Vorgabe:** die sechs Issues und der Abschnitt [Entscheidungen](#entscheidungen)

| Issue | Inhalt | Aufgabe |
|---|---|---|
| [#220](https://github.com/McNamara84/lilly/issues/220) `SV-022` | `%` und `_` als normale Zeichen suchen | 1, 2 |
| [#219](https://github.com/McNamara84/lilly/issues/219) `SV-021` | Kennzeichen auf das Cover statt auf den Titel | 3 |
| [#187](https://github.com/McNamara84/lilly/issues/187) `SV-016` | Leerzeichen beim Tippen behalten | 4 |
| [#200](https://github.com/McNamara84/lilly/issues/200) `UX-011` | Filterleiste auf dem Handy kompakt halten | 5 |
| [#186](https://github.com/McNamara84/lilly/issues/186) `SV-015` | Einträge nach den ersten 50 erreichen | 6, 7 |
| [#203](https://github.com/McNamara84/lilly/issues/203) `PWA-004` | „Ausstehend“ nach der Synchronisierung entfernen | 8 |

## Entscheidungen

Mit Holger am 28.12.2026 abgestimmt:

1. **Umfang:** Alle sechs Issues kommen in einen PR.
2. **Nachladen:** Beim Scrollen lädt LILLY dreimal je 100 Einträge nach. Danach pausiert es mit dem Knopf „Weitere laden“. Ein Klick lädt die nächsten 100 und gibt wieder drei automatische Ladevorgänge frei. So bleiben Impressum und Datenschutz erreichbar.
3. **Filterleiste auf dem Handy:** Zwei Zeilen: oben Serie und „Filter (2)“, darunter die Status-Chips. Alles andere öffnet sich nur auf Wunsch.

Beim Planen festgelegt, bitte beim Lesen prüfen:

4. **Zähler:** „Filter (n)“ zählt nur Filter, die im Feld verborgen sind: Auflage, Heftnummer, Zustand, Titel und Autor. Serie und Status sind ohnehin sichtbar.
5. **Adresse:** `page` und `per_page` entfallen in der Adresse von `/collection`. Ein alter Link mit `?page=2` beginnt beim ersten Eintrag.
6. **Kennzeichen:** Status und „Ausstehend“ stehen rechts oben unter dem Zustand, nicht am unteren Rand. Dort steht seit [#185](https://github.com/McNamara84/lilly/pull/185) der Hinweis auf ein Ersatzcover. „Gesucht“ wird zum beschrifteten Kennzeichen wie „Doppelt“.
7. **Verlauf:** Aufeinanderfolgendes Tippen in demselben Feld ergibt einen Eintrag im Browserverlauf. Jede andere Filteränderung ergibt wie bisher einen eigenen.
8. **Offline-Suche:** Sie ignoriert künftig Akzente. Der Server findet mit „muller“ auch „Müller“, die Offline-Suche bisher nicht. Issue 220 verlangt gleiche Ergebnisse.
9. **Suche auf dem Server:** Die Suchbegriffe werden vor dem Binden maskiert, das SQL bleibt gleich. `LOCATE` wie bei der Mitgliedersuche scheidet aus: Im Test mit MariaDB 13.1.2 fand es mit „muller“ kein „Müller“.

**Nicht enthalten:**

- Pfeiltasten im Statusfilter und Zurück-Taste im Detailfenster: gehören zu [#194](https://github.com/McNamara84/lilly/issues/194)
- Sperre gegen Doppelklick: gehört zu [#193](https://github.com/McNamara84/lilly/issues/193)
- Position nach dem Wechsel auf eine andere Seite. Issue 186 verlangt sie nur nach dem Öffnen und Schließen eines Eintrags.
- Aufgefallen beim Lesen des Codes, nicht nachgestellt: Ein offline angelegter, noch nicht übertragener Eintrag öffnet sich in `/collection` als neues Exemplar (`selectedEntry = entry.id > 0 ? entry : null`). Speichern legt dann ein zweites an.

## Global Constraints

- Branch `fix/collection-page` in einem eigenen Worktree, abgezweigt von `origin/main` bei `6bccad5`. Die Arbeit an den Dashboard-Zahlen samt ihrer Änderung an `docs/architecture.md` ist darin schon enthalten.
- Code, Kommentare und Commits auf Englisch; Oberfläche und `docs/` auf Deutsch.
- Commit-Titel beginnen mit `Feature:`, `Fix:`, `Refactor:` oder `Chore:`.
- Svelte 5 Runes und TypeScript, keine Stores und kein `$:`. API-Aufrufe nur über `src/lib/api/`.
- Jeden Suchwert als Parameter binden. Die Sammlungssuche bleibt unter p95 500 ms.
- WCAG 2.1 AA in beiden Themes; Texte der Kennzeichen mindestens 10 px und 4,5:1.
- Neuer und geänderter Code erreicht mindestens 80 % Testabdeckung.
- Keine Migration, keine neue Abhängigkeit, keine neue Konfiguration.
- Ein Merge nach `main` deployt nach Produktion.

**Tests vorbereiten:** Frontend-Befehle laufen in `frontend/`. Backend-Tests brauchen den Container und die drei Variablen aus [CONTRIBUTING.md](../CONTRIBUTING.md#development-environment). Ohne `DATABASE_URL` überspringen sie sich selbst und sind trotzdem grün.

## Review Focus

1. **Bestand ändert sich zwischen zwei Seiten**, etwa durch ein zweites Gerät: Kein Eintrag fehlt oder erscheint doppelt. Ein doppelter Schlüssel ließe das Raster abstürzen. → Aufgabe 6
2. **Eine Seite scheitert beim Erneuern:** Die bisherige Liste bleibt stehen, die Meldung erscheint darüber. → Aufgabe 6
3. **Tippen, während die vorige Suche noch navigiert, danach zurück und vorwärts:** Kein Zeichen geht verloren, die Felder folgen dem Verlauf. → Aufgabe 4
4. **In „Fehlend“ weit unten speichern:** Die Zeile verschwindet sofort, die Position bleibt. → Aufgabe 7
5. **Die Synchronisierung endet, während ein offline angelegter Eintrag offen ist:** Die Eingabe bleibt, und Speichern ändert genau diesen Eintrag. → Aufgabe 8

## Dateien

| Datei | Aufgabe der Datei |
|---|---|
| `backend/src/db/search.rs` (neu) | Suchbegriffe für `LIKE` maskieren |
| `backend/src/db/collection.rs`, `trades.rs`, `import_review.rs` | Maskierte Begriffe binden |
| `frontend/src/lib/collection/collection-list.svelte.ts` (neu) | Seiten laden, erneuern, einzelne Zeilen ersetzen |
| `frontend/src/lib/components/collection/LoadMore.svelte` (neu) | Zähler, Knopf und automatisches Nachladen |
| `frontend/src/lib/components/collection/CollectionFilterBar.svelte` | Eingaben halten, Layout |
| `frontend/src/lib/components/collection/CoverCard.svelte`, `CoverGrid.svelte` | Kennzeichen, günstiges Rendern langer Listen |
| `frontend/src/lib/offline/status.svelte.ts`, `queue.ts` | Änderung melden, vorläufige IDs auflösen |
| `frontend/src/lib/offline/collection.ts` | Offline-Suche |
| `frontend/src/routes/collection/+page.svelte`, `add/+page.svelte` | Module verbinden |

---

### Task 1: Serversuche ohne Platzhalter

**Files:**
- Create: `backend/src/db/search.rs`
- Modify: `backend/src/db/mod.rs`, `collection.rs` (`bind_author!`, `bind_filters!`, `bind_missing_filters!`), `trades.rs` (vier Suchfunktionen), `import_review.rs:265`
- Test: `#[cfg(test)]` in denselben Dateien

**Interfaces:**
- Produces: `pub fn escape_like(term: &str) -> String` in `crate::db::search`

- [ ] **Step 1: Test für die Maskierung schreiben**

```rust
#[test]
fn escapes_every_like_metacharacter_once() {
    assert_eq!(escape_like("100%"), r"100\%");
    assert_eq!(escape_like("a_b"), r"a\_b");
    assert_eq!(escape_like(r"Pfad\zum"), r"Pfad\\zum");
    assert_eq!(escape_like("Müller & Söhne"), "Müller & Söhne");
}
```

- [ ] **Step 2: Datenbanktests schreiben**

In `collection.rs` als `searches_take_wildcards_literally`, mit eigener Serie wie in `paged_candidates_preserve_filters_privacy_and_author_ties`. Hefte 1 bis 5 heißen `100% Tod`, `1000 Jahre`, `a_b`, `axb` und `Pfad\zum`; Autor von Heft 1 ist `50% Müller {suffix}`. Je Begriff gelten für `find_collection_entries` und `count_collection_entries` sowie mit einem Nutzer ohne Einträge für `find_missing_issues` und `count_missing_issues` dieselben Nummern:

```rust
for (params, numbers) in [
    (title("100%"), vec![1]),
    (title("%"), vec![1]),
    (title("a_b"), vec![3]),
    (title(r"\"), vec![5]),
    (author("50% muller"), vec![1]),
    (author("_"), vec![]),
    (q("0% "), vec![1]),
] { /* compare the issue numbers and the count of all four functions */ }
```

`title`, `author` und `q` sind Closures, die `CollectionQueryParams` mit `series_slug`, `page: 1` und `per_page: 50` bauen. In `trades.rs` den bestehenden Test um `q: Some("%".into())` ergänzen: Alle vier Funktionen liefern null Treffer. In `import_review.rs` den bestehenden Test um `query: Some("%".into())` und `Some("_".into())` ergänzen: jeweils null Treffer in `find_review_items` und `count_review_items`.

- [ ] **Step 3: Tests ausführen, sie schlagen fehl**

Run: `cargo test --locked -p lilly-backend db::`
Expected: `escape_like` fehlt; nach einem leeren Durchreicher scheitern die Datenbanktests an zu vielen Treffern.

- [ ] **Step 4: `escape_like` umsetzen und an allen Bindestellen einsetzen**

`\`, `%` und `_` erhalten je einen vorangestellten `\`. Das SQL bleibt unverändert, damit die geprüften Ausführungspläne gelten. In `trades.rs` einmal je Funktion `params.search().map(escape_like)` bilden und als `Option<&str>` binden, damit `? IS NULL` weiter greift. Die Mitgliedersuche in `community.rs` sucht bereits wörtlich und bleibt unverändert; ihr Test mit `%25` deckt sie ab.

- [ ] **Step 5: Tests und Prüfungen ausführen**

Run: `cargo test --locked --workspace` und `cargo clippy --locked --workspace --all-targets -- -D warnings`
Expected: PASS, auch `author_filter_looks_up_the_matching_authors_first` und `collection_queries_start_with_the_own_entries`

- [ ] **Step 6: Commit** `Fix: Treat wildcards as normal characters in searches`

---

### Task 2: Offline-Suche wie auf dem Server

**Files:**
- Modify: `frontend/src/lib/offline/collection.ts:88-146`
- Test: `frontend/tests/offline-collection.test.ts`

- [ ] **Step 1: Test schreiben**

```ts
it.each([
	['title', 'muller', ['Müller']],
	['title', 'CAFE', ['Café']],
	['title', '100%', ['100% Tod']],
	['title', '_', []],
	['title', 'strasse', []],
	['author', 'bela', ['Müller']],
	['q', 'bela', ['Müller']]
] as const)('finds %s "%s" like the server', (field, term, titles) => {
	const entries = ['Müller', 'Café', '100% Tod', '1000 Jahre', 'Straße'].map((title, index) => ({
		...entry, id: index + 1, issue_id: index + 1, issue_number: index + 1, title
	}));
	const result = filterLocalCollection(entries, { [field]: term }, new Map([[1, ['Béla Kühn']]]));
	expect(result.data.map(({ title }) => title)).toEqual(titles);
});
```

Die Erwartung „strasse“ findet nicht „Straße“ entspricht dem gemessenen Verhalten von `LIKE` mit `utf8mb4_unicode_ci`.

- [ ] **Step 2: Test ausführen**

Run: `npx vitest run tests/offline-collection.test.ts`
Expected: FAIL bei `muller`, `CAFE` und `bela`

- [ ] **Step 3: `function searchKey(text: string): string` ergänzen**

Nach NFD zerlegen, Zeichen der Klasse `\p{M}` entfernen, dann `toLocaleLowerCase('de')`. Für alle drei Suchbegriffe sowie Titel und Autoren verwenden.

- [ ] **Step 4: Test erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Fix: Ignore accents in the offline search like the server`

---

### Task 3: Kennzeichen auf dem Cover

**Files:**
- Modify: `frontend/src/lib/components/collection/CoverCard.svelte`
- Test: `frontend/tests/collection-components.test.ts`

**Interfaces:**
- Produces: `data-testid="cover-marks"` auf dem Bereich, der Cover und alle Kennzeichen umschließt; `data-testid="status-mark"` auf „Doppelt“ und „Gesucht“

- [ ] **Step 1: Tests schreiben und den Test zum pulsierenden Punkt ersetzen**

```ts
it.each([
	['owned', null], ['duplicate', 'Doppelt'], ['wanted', 'Gesucht'], ['missing', null]
] as const)('keeps every mark of a %s issue on the cover', (status, label) => {
	render(CoverCard, {
		props: { entry: makeEntry({ status, sync_state: 'pending', edition: secondSkulls.edition }), read: true }
	});
	const cover = screen.getByTestId('cover-marks');
	expect(cover).toContainElement(screen.getByTestId('sync-state'));
	expect(cover).toContainElement(screen.getByTestId('read-badge'));
	expect(cover).not.toContainElement(screen.getByTitle('Dunkle Zukunft'));
	expect(cover).not.toContainElement(screen.getByTestId('edition-label'));
	if (label) expect(within(cover).getByTestId('status-mark')).toHaveTextContent(label);
	else expect(screen.queryByTestId('status-mark')).not.toBeInTheDocument();
});

it('names a wish in the order of the visible marks', () => {
	render(CoverCard, { props: { entry: makeEntry({ status: 'wanted', condition_grade: null }) } });
	expect(screen.getByTestId('cover-card')).toHaveAccessibleName(
		'#42 Kein Cover #42 Gesucht Dunkle Zukunft Status: Gesucht Exemplar 1 Maddrax'
	);
});
```

- [ ] **Step 2: Test ausführen**

Run: `npx vitest run tests/collection-components.test.ts`
Expected: FAIL, `cover-marks` fehlt

- [ ] **Step 3: Karte umbauen**

- Der Bereich mit `aspect-[2/3]` wird `relative` und nimmt alle Kennzeichen auf. Titel und Auflage folgen danach im normalen Fluss.
- Links oben stehen Nummer und „Gelesen“, rechts oben untereinander Zustand, Status und „Ausstehend“ oder „Konflikt“, rechtsbündig mit `gap-1`.
- „Doppelt“ und „Gesucht“: `text-[10px]`, schwarze Schrift auf `--color-status-duplicate` beziehungsweise `--color-status-wanted`. „Ausstehend“ ebenfalls `text-[10px]`.
- Der pulsierende Punkt entfällt. Der Streifen für „Vorhanden“ bleibt am unteren Rand des Covers.
- `accessibleName` nennt „Gesucht“ an derselben Stelle wie „Doppelt“.

- [ ] **Step 4: Test erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Fix: Keep status marks on the cover`

---

### Task 4: Eingaben in Textfiltern behalten

**Files:**
- Modify: `frontend/src/lib/components/collection/CollectionFilterBar.svelte`, `frontend/src/routes/collection/+page.svelte:103-136`
- Test: `frontend/tests/collection-filter-bar.test.ts`, `frontend/tests/collection-page.test.ts`

**Interfaces:**
- Produces: `onfilterchange: (params: CollectionQueryParams, replace?: boolean) => void`. Der zweite Wert wird nur beim fortgesetzten Tippen in demselben Feld übergeben und ist dann `true`.

- [ ] **Step 1: Tests für die Filterleiste schreiben**

Alle mit Fake-Timern; `type(value)` steht für `fireEvent.input(field, { target: { value } })`.

```ts
it.each(['title', 'author'])('keeps what is typed in the %s filter', async (name) => {
	const { rerender } = render(CollectionFilterBar, { props: { series_options: seriesOptions, onfilterchange } });
	const field = screen.getByTestId(`${name}-filter`);
	await type('Der ');
	await vi.advanceTimersByTimeAsync(300);
	expect(onfilterchange).toHaveBeenLastCalledWith({ [name]: 'Der' });
	await type('Der F'); // the address of the first search arrives only now
	await rerender({ value: { [name]: 'Der' } });
	expect(field).toHaveValue('Der F');
	await type('Der Flug ');
	await vi.advanceTimersByTimeAsync(300);
	expect(onfilterchange).toHaveBeenLastCalledWith({ [name]: 'Der Flug' }, true);
	await rerender({ value: { [name]: 'Der Flug' } });
	expect(field).toHaveValue('Der Flug ');
});

it('follows the history and starts a new entry afterwards', async () => {
	// type "Berlin", confirm it, then go back and forward
	await rerender({ value: {} });
	expect(field).toHaveValue('');
	await rerender({ value: { title: 'Berlin' } });
	expect(field).toHaveValue('Berlin');
	await type('Berliner');
	await vi.advanceTimersByTimeAsync(300);
	expect(onfilterchange).toHaveBeenLastCalledWith({ title: 'Berliner' });
});

it('drops a pending search when the address changes', async () => {
	await type('Berlin');
	await rerender({ value: { author: 'Zybell' } });
	await vi.advanceTimersByTimeAsync(300);
	expect(onfilterchange).not.toHaveBeenCalled();
	expect(field).toHaveValue('');
});

it('does not search again for a trailing space', async () => {
	// value is { title: 'Der' }
	await type('Der ');
	await vi.advanceTimersByTimeAsync(300);
	expect(onfilterchange).not.toHaveBeenCalled();
});
```

Außerdem: Titel tippen, danach Autor tippen ergibt zwei Aufrufe ohne `true`. `keeps inputs usable and emits only the latest rapid edit …` erwartet beim zweiten Aufruf nun `({ title: 'Latest search' }, true)`.

- [ ] **Step 2: Test für die Seite schreiben**

Zweimal nacheinander im Titelfeld tippen: `goto` erhält zuerst `{ replace: false, reset: false }`, dann `{ replace: true, reset: false }`.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/collection-filter-bar.test.ts tests/collection-page.test.ts`
Expected: FAIL, das Feld enthält `Der` statt `Der F`

- [ ] **Step 4: Umsetzen**

Die Leiste merkt sich die serialisierte Abfrage, die sie zuletzt gemeldet oder übernommen hat (`serializeCollectionQuery`). Regeln:

- Kommt derselbe Wert als `value` zurück, ist er das eigene Echo. Kein Feld ändert sich.
- Ein anderer Wert stammt von außen: wartende Suche abbrechen, alle Felder übernehmen, Wert merken und die Tippfolge beenden.
- Eine Auswahl oder ein Chip bricht die wartende Suche ab, meldet sofort alle Felder und beendet die Tippfolge.
- Verzögertes Tippen meldet nur, wenn sich die serialisierte Abfrage ändert. `replace` ist `true`, wenn die vorige Meldung aus demselben Feld stammt.

Die Seite reicht `replace` an `navigateToCollection` weiter.

- [ ] **Step 5: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 6: Commit** `Fix: Keep typed text in the collection filters`

---

### Task 5: Kompakte Filterleiste

**Files:**
- Modify: `frontend/src/app.css`, `frontend/src/lib/components/collection/CollectionFilterBar.svelte`
- Test: `frontend/tests/collection-filter-bar.test.ts`

**Interfaces:**
- Produces: Tailwind-Variante `roomy`; `data-testid="metadata-filters"` für das Feld und `advanced-filter-toggle` für den Knopf bleiben, neu ist `close-filters`

- [ ] **Step 1: Tests schreiben**

```ts
it('opens and closes the detailed filters only on request', async () => {
	const { rerender } = render(CollectionFilterBar, {
		props: { series_options: seriesOptions, value: { title: 'Eis', author: 'Zybell', status: 'owned' }, onfilterchange }
	});
	const toggle = screen.getByTestId('advanced-filter-toggle');
	expect(toggle).toHaveTextContent('Filter (2)'); // the status is visible anyway
	expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await userEvent.click(toggle);
	expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await rerender({ value: { title: 'Eis' } });
	expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await userEvent.click(screen.getByTestId('close-filters'));
	expect(toggle).toHaveAttribute('aria-expanded', 'false');
	expect(toggle).toHaveFocus();
	await rerender({ value: { title: 'Eis', status: 'wanted' } });
	expect(toggle).toHaveAttribute('aria-expanded', 'false');
});
```

Dazu: Escape im offenen Feld schließt es und setzt den Fokus auf den Knopf. Ohne verborgenen Filter lautet der Knopf „Filter“.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/collection-filter-bar.test.ts`
Expected: FAIL, die Filter sind bereits offen

- [ ] **Step 3: Layout umbauen**

`app.css` direkt nach den Importen:

```css
/* Enough room for the complete filter bar. A phone in landscape format is wide but not high. */
@custom-variant roomy (@media (width >= 40rem) and (height >= 31.25rem));
```

- Außenabstand der Leiste `px-4 sm:px-6 lg:px-8`, wie der übrige Inhalt.
- Kompakt, Zeile 1: Serienauswahl (`flex-1 min-w-0`) und Knopf. Zeile 2: Status-Chips, seitlich scrollbar, ohne Umbruch. Beide Zeilen zusammen höchstens 120 px.
- Kompakt, geöffnetes Feld: absolut unter der Leiste, deckender Hintergrund `--surface-raised`, `max-height` bis zur unteren Navigation (`100dvh`, `--bottom-nav-space`), eigener Bildlauf. Inhalt: Auflage, Sortierung mit Richtung, Heftnummer, Zustand, Titel, Autor, „Alle zurücksetzen“ und der Knopf „Ergebnisse anzeigen“ (`close-filters`).
- Ab `roomy`: Das Feld steht immer offen in der Leiste, Knopf und „Ergebnisse anzeigen“ sind ausgeblendet. Umbruch ist erlaubt.
- Jedes Bedienelement gibt es nur einmal im DOM, damit Beschriftungen eindeutig bleiben.
- Das automatische Öffnen in `$effect` entfällt.

- [ ] **Step 4: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Fix: Keep the collection filter bar compact on phones`

---

### Task 6: Sammlung seitenweise laden

**Files:**
- Create: `frontend/src/lib/collection/collection-list.svelte.ts`
- Test: `frontend/tests/collection-list.test.ts`

**Interfaces:**
- Consumes: `fetchCollection(params, signal)` aus `#lib/api/collection.js`
- Produces:

```ts
export const COLLECTION_PAGE_SIZE = 100;
export type CollectionListQuery = Omit<CollectionQueryParams, 'page' | 'per_page'>;

export interface CollectionList {
	readonly entries: CollectionEntry[];
	readonly total: number;
	/** The first page of a new query is loading. */
	readonly loading: boolean;
	readonly loadingMore: boolean;
	readonly hasMore: boolean;
	readonly error: string | null;
	readonly moreError: string | null;
	load(query: CollectionListQuery): Promise<void>;
	loadMore(): Promise<void>;
	/** Reloads all loaded pages and replaces the rows at once. */
	refresh(): Promise<void>;
	/** Shows a saved change before the refresh confirms it. Null removes the row. */
	replaceRow(row: CollectionEntry, next: CollectionEntry | null): void;
	dispose(): void;
}

export function createCollectionList(): CollectionList;
```

- [ ] **Step 1: Tests schreiben**

`fetchCollection` ist ein Mock über einem veränderbaren Array `stock`, der `page` und `per_page` auswertet und `total: stock.length` liefert. `ids(from, to)` erzeugt Einträge.

```ts
it('reaches every entry of a large collection', async () => {
	stock = ids(1, 2529);
	await list.load({ status: 'missing', series_slug: 'john-sinclair' });
	expect(list.entries).toHaveLength(100);
	while (list.hasMore) await list.loadMore();
	expect(list.entries.map(({ id }) => id)).toEqual(stock.map(({ id }) => id));
	expect(fetchCollection).toHaveBeenCalledTimes(26);
});

it('neither skips nor repeats entries when the collection changes between pages', async () => {
	stock = ids(1, 250);
	await list.load({});
	stock = stock.slice(1); // removed on another device
	await list.loadMore();
	expect(list.entries.map(({ id }) => id)).toEqual(ids(2, 201).map(({ id }) => id));
	expect(list.total).toBe(249);
});

it('keeps the rows when a refresh fails', async () => {
	stock = ids(1, 250);
	await list.load({});
	await list.loadMore();
	fetchCollection.mockImplementationOnce(serve).mockRejectedValueOnce(new Error('Unavailable'));
	await list.refresh();
	expect(list.entries).toHaveLength(200);
	expect(list.error).toBe('Unavailable');
	expect(list.loading).toBe(false);
});
```

Weitere Fälle mit je einem eigenen Test:

- `replaces a repeated row instead of adding it`: Seite 2 enthält bei gleichem `total` einen Eintrag von Seite 1; jeder Schlüssel kommt einmal vor.
- `treats missing issues as different rows`: Einträge mit `id: 0` und verschiedenen `issue_id` bleiben alle erhalten.
- `never shows the skeleton during a refresh`: `loading` bleibt `false`, `entries` bleibt bis zum Ende der letzten Seite unverändert.
- `a new query aborts loading more and a refresh`: Das Signal ist abgebrochen, eine späte Antwort ändert nichts.
- `ignores a second loadMore while one is running`: ein Aufruf von `fetchCollection`.
- `keeps the rows and offers a retry when loading more fails`: `moreError` lautet „Weitere Einträge konnten nicht geladen werden.“, der nächste `loadMore` lädt dieselbe Seite.
- `removes or replaces a single row`: `replaceRow(row, null)` senkt `total` um eins; `replaceRow(row, next)` behält die Position.
- `dispose aborts the running request`.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/collection-list.test.ts`
Expected: FAIL, Modul fehlt

- [ ] **Step 3: Modul umsetzen**

- Zeilenschlüssel wie in `CoverGrid`: `entry.id || \`missing-${entry.issue_id}\``.
- `hasMore` richtet sich nach geladenen Seiten × 100 gegen `total`, nicht nach der Zahl der Zeilen. Eine leere Seite beendet das Nachladen.
- Meldet eine weitere Seite ein anderes `total`, zählt sie als geladen, und `refresh()` lädt alle Seiten neu.
- `refresh()` lädt nacheinander, endet am neuen `total` und ersetzt `entries` und `total` gemeinsam. Läuft gerade `load()`, startet es dieses neu.
- `load()` leert wie bisher erst mit der Antwort; bei einem Fehler zeigt es keine Einträge und die Meldung in `error`.

- [ ] **Step 4: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Feature: Load the collection page by page`

---

### Task 7: Nachladen auf der Seite

**Files:**
- Create: `frontend/src/lib/components/collection/LoadMore.svelte`
- Modify: `frontend/src/routes/collection/+page.svelte`, `frontend/src/lib/components/collection/CoverGrid.svelte`, `frontend/src/lib/utils/collection-query.ts`
- Test: `frontend/tests/load-more.test.ts` (neu), `frontend/tests/collection-page.test.ts`, `frontend/tests/collection-query.test.ts`

**Interfaces:**
- Consumes: `createCollectionList()` aus Aufgabe 6, `onfilterchange` aus Aufgabe 4
- Produces: `LoadMore` mit den Props `shown: number`, `total: number`, `has_more: boolean`, `loading: boolean`, `error: string | null`, `onload: (requested: boolean) => void`. `requested` ist beim Klick `true`, beim automatischen Laden `false`. Test-IDs: `collection-count`, `collection-load-more`.

- [ ] **Step 1: Tests für `LoadMore` schreiben**

`IntersectionObserver` als Stub, der den Callback bei jedem `observe` mit `isIntersecting: true` aufruft.

```ts
it('loads three times by itself, then waits for the button', async () => {
	const { rerender } = render(LoadMore, { props: { shown: 100, total: 2529, has_more: true, loading: false, error: null, onload } });
	for (const shown of [200, 300, 400, 400]) await rerender({ shown });
	expect(onload.mock.calls).toEqual([[false], [false], [false]]);
	expect(screen.getByTestId('collection-count')).toHaveTextContent('400 von 2.529 Einträgen');
	await userEvent.click(screen.getByRole('button', { name: 'Weitere laden' }));
	expect(onload).toHaveBeenLastCalledWith(true);
	await rerender({ shown: 500 });
	expect(onload).toHaveBeenLastCalledWith(false);
});
```

Weitere Fälle: Ohne `IntersectionObserver` funktioniert der Knopf. Während `loading` lädt weder Klick noch Scrollen erneut, und der Knopf behält den Fokus (`aria-disabled` statt `disabled`, Text „Lädt …“). Bei `error` erscheint die Meldung mit `role="alert"`, der Knopf heißt „Erneut versuchen“, automatisches Laden pausiert. Ohne `has_more` bleibt nur der Zähler mit `role="status"`.

- [ ] **Step 2: Tests für die Seite schreiben**

- `loads one hundred entries per request`: Der erste Aufruf enthält `page: 1, per_page: 100`.
- `keeps the list while a saved change is confirmed`: Zwei Seiten laden, Eintrag 150 ändern. Nach dem Speichern ist `cover-grid-skeleton` nie im Dokument, und 200 Karten bleiben; das Rasterelement ist dasselbe Objekt.
- `removes an added issue from the missing ones at once`: Mit `?series_slug=maddrax&status=missing` speichern, während die erneute Abfrage noch offen ist. Die Karte ist weg, der Zähler um eins kleiner.
- `starts a changed query at the first entry`: Nach einer neuen Adresse wird mit `page: 1` geladen und `scrollIntoView` aufgerufen, wenn der Listenanfang über dem sichtbaren Bereich liegt.
- `moves the focus to the first new entry after the button`: Nach dem Klick hat Karte 101 den Fokus; nach automatischem Laden bleibt er, wo er war.
- `ignores the page of an old link`: `/collection?page=3&title=Eis` führt zu `goto('/collection?title=Eis', { replace: true, reset: false })`.
- In `collection-query.test.ts` die Erwartungen ohne `page` und `per_page` schreiben.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/load-more.test.ts tests/collection-page.test.ts tests/collection-query.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- `LoadMore` beobachtet den Knopf mit `rootMargin: '600px'` und beobachtet ihn nach jeder Änderung von `shown` neu. Ein Observer meldet sonst nichts, wenn der Knopf sichtbar bleibt.
- Zahlen mit `toLocaleString('de-DE')`.
- Die Seite ersetzt `entries`, `total`, `loading`, `error` und `loadCollection` durch `createCollectionList()`. `LoadMore` steht in `{#key}` der serialisierten Abfrage, damit die automatischen Ladevorgänge neu zählen.
- Nach dem Speichern: geänderten Eintrag mit `replaceRow(entry, updated)` zeigen, einen ergänzten aus „Fehlend“ und einen gelöschten mit `replaceRow(entry, null)` entfernen, dann `refresh()`. `handleSelect` merkt sich dafür die gewählte Zeile.
- Vor der Filterleiste steht ein leeres Element mit `scroll-margin-top: 3.5rem` als Ziel für `scrollIntoView`.
- `page` und `per_page` aus `normalizeCollectionQuery`, `parseCollectionQuery` und `serializeCollectionQuery` entfernen.
- `CoverGrid`: Jede Karte erhält eine Hülle mit `content-visibility: auto` und `contain-intrinsic-size: auto 250px`, damit 2.500 Karten flüssig bleiben.

- [ ] **Step 5: Alle Frontend-Tests ausführen**

Run: `npm run test`
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Make every collection entry reachable`

---

### Task 8: Listen nach der Synchronisierung erneuern

**Files:**
- Modify: `frontend/src/lib/offline/status.svelte.ts`, `frontend/src/lib/offline/queue.ts` (`drainQueue`), `frontend/src/lib/offline/collection.ts` (Export), `frontend/src/lib/api/collection.ts` (`updateCollectionEntry`), `frontend/src/routes/collection/+page.svelte`, `frontend/src/routes/collection/add/+page.svelte`
- Test: `frontend/tests/offline-status-lifecycle.test.ts`, `offline-collection.test.ts`, `collection-api-offline.test.ts`, `collection-page.test.ts`, `collection-add-page.test.ts`

**Interfaces:**
- Consumes: `refresh()` aus Aufgabe 6
- Produces: `getOfflineStatus().collectionRevision: number`; `confirmedEntryId(id: number): number` in `queue.ts`

- [ ] **Step 1: Tests für die Meldung schreiben**

```ts
it('reports confirmed and parked changes, but not the first look at the queue', async () => {
	const module = await import('#lib/offline/status.svelte.js');
	const revision = () => module.getOfflineStatus().collectionRevision;
	const show = async (pending: number, conflicts: number) => {
		mocks.listMutations.mockResolvedValue(Array(pending).fill({}));
		mocks.listConflicts.mockResolvedValue(Array(conflicts).fill({}));
		await module.refreshOfflineStatus();
	};
	await show(2, 1);
	expect(revision()).toBe(0);
	await show(3, 1); // a new local change
	expect(revision()).toBe(0);
	await show(1, 1); // sent, by this or another tab
	expect(revision()).toBe(1);
	await show(0, 2); // parked
	expect(revision()).toBe(2);
	await show(0, 1); // resolved
	expect(revision()).toBe(3);
	mocks.getCachedProfile.mockResolvedValue({ id: 8 });
	await show(0, 0); // another member
	expect(revision()).toBe(3);
});
```

- [ ] **Step 2: Tests für vorläufige IDs schreiben**

- `offline-collection.test.ts`: Nach dem Übertragen eines offline angelegten Eintrags liefert `confirmedEntryId(temporaryId)` die ID des Servers; unbekannte und positive IDs bleiben unverändert.
- `collection-api-offline.test.ts`: `updateCollectionEntry(temporaryId, { notes: 'Neu' })` nach der Übertragung ändert den bestätigten Eintrag und sendet keine Anfrage an eine negative ID.

- [ ] **Step 3: Tests für beide Seiten schreiben**

`#lib/offline/status.svelte.js` mit steuerbarer `collectionRevision` mocken.

- `/collection`: Steigt der Wert, verschwindet „Ausstehend“ ohne Skelett. Ein neuer Konflikt erscheint als „Konflikt“.
- `/collection/add`: Steigt der Wert, lädt die Seite nur die Einträge neu. `fetchAllSeriesIssues` läuft einmal, das Raster bleibt sichtbar.
- Beide: Ein offenes Detailfenster mit der Notiz „Noch nicht gespeichert“ bleibt mit diesem Text offen.
- `/collection/add`: Wechselt die Serie während des Erneuerns, wird die alte Antwort verworfen.

- [ ] **Step 4: Tests ausführen**

Run: `npx vitest run tests/offline-status-lifecycle.test.ts tests/offline-collection.test.ts tests/collection-api-offline.test.ts tests/collection-page.test.ts tests/collection-add-page.test.ts`
Expected: FAIL

- [ ] **Step 5: Umsetzen**

- `refreshOfflineStatus()` erhöht `collectionRevision`, wenn für dasselbe Profil weniger Änderungen ausstehen oder sich die Zahl der Konflikte ändert. Der erste Stand eines Profils zählt nicht. So reagieren auch andere Tabs, ohne eigene Übertragung.
- `drainQueue` merkt sich nach dem Bestätigen je Anlage die Zuordnung `temp_entry_id` → `result.entry.id` in einer `Map` des Moduls. `updateCollectionEntry` löst die ID damit zuerst auf.
- Beide Seiten rufen bei einem höheren Wert ihre Erneuerung auf. Sie ändern `selectedEntry`, `selectedIssue` und `selectedEntries` dabei nicht, weil das Detailfenster seine Felder sonst zurücksetzt.
- In `/collection/add` gewinnt die zuletzt gestartete Abfrage der Einträge, auch gegenüber `loadGrid`.

- [ ] **Step 6: Alle Frontend-Tests ausführen**

Run: `npm run test`
Expected: PASS

- [ ] **Step 7: Commit** `Fix: Update collection lists after synchronisation`

---

### Task 9: Browsertests, Dokumentation und Abnahme

**Files:**
- Create: `frontend/e2e/collection-paging.spec.ts`
- Modify: `frontend/e2e/collection.spec.ts`, `collection-a11y.spec.ts`, `pwa-resilience.spec.ts`
- Modify: `docs/uxdesign.md` (5.1, 5.2, 6.2, 7.3, 8.1), `docs/components.json` (`CoverCard`, `CoverGrid`, `CollectionFilterBar`, neu `LoadMore`), `docs/screens.json` (`collection`), `docs/architecture.md` (7.2)

- [ ] **Step 1: Tests für die lange Liste schreiben**

`collection-paging.spec.ts` meldet `e2e-performance@lilly.app` mit dem Passwort aus `pwa_fixtures.rs` an. Das Konto hat 200 Einträge. Lighthouse misst damit, daher **nur lesen**.

- Scrollen lädt bis „200 von 200 Einträgen“; danach ist `footer-privacy-link` sichtbar.
- Tastatur: Fokus auf „Weitere laden“, Enter, der Fokus liegt auf Karte 101.
- Eintrag 150 öffnen und mit Escape schließen: `scrollY` weicht höchstens 2 px ab.
- Sortierung ändern: Der erste Eintrag der neuen Reihenfolge ist sichtbar.
- Offline (nicht WebKit, siehe `pwa-offline.spec.ts`): Neu laden und alle 200 Einträge erreichen.

- [ ] **Step 2: Tests für Filter und Handy schreiben**

- `collection.spec.ts`: „Der “ tippen, 500 ms warten, „Flug“ tippen; das Feld enthält „Der Flug“. Einmal zurück führt zu `/collection`.
- Mit den Größen 320 × 568, 375 × 812 und 667 × 375: Leiste mit zwei aktiven Filtern höchstens 120 px hoch, `document.documentElement.scrollWidth` gleich `clientWidth`, nach der Wahl von „Vorhanden“ bleiben die Filter geschlossen.
- `collection-a11y.spec.ts`: geöffnetes Filterfeld bei 375 × 812 mit axe prüfen.
- Vorhandene Tests, die Sortierung oder Zurücksetzen bedienen, öffnen vorher das Feld, wenn der Knopf sichtbar ist.

- [ ] **Step 3: Test für die Synchronisierung schreiben**

`pwa-resilience.spec.ts`: Offline die Notiz eines Eintrags in `/collection` ändern, „Ausstehend“ sehen, verbinden, auf „Synchronisiert“ warten. „Ausstehend“ verschwindet ohne Neuladen.

- [ ] **Step 4: Dokumentation anpassen**

- `uxdesign.md`: Nachladen mit Pause, zweizeilige Leiste statt horizontalem Scrollen, Lage der Kennzeichen, `content-visibility` statt Virtualisierung.
- `architecture.md` 7.2: Listen erneuern sich nach Übertragung, Konflikt und Lösung eines Konflikts; die Offline-Suche ignoriert Akzente wie die Datenbank.

- [ ] **Step 5: E2E-Stack auf freien Ports starten und Browser nacheinander testen**

Auf Holgers Rechner belegt Herd Port 80. Eine Override-Datei in `.tmp/` legt Caddy und Mailpit auf freie Ports (`ports: !override`) und setzt `APP_BASE_URL`. Dazu `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL` und `MAILPIT_API_URL` setzen.

Run, einzeln: `npx playwright test --project=chromium`, `--project=firefox`, `--project=webkit`, `npm run test:e2e:mobile`, `npm run test:lighthouse`
Expected: PASS; Lighthouse für `/collection` FCP ≤ 3.000 ms und Performance ≥ 0,90, obwohl die erste Seite nun 100 statt 50 Einträge enthält

- [ ] **Step 6: Übrige Prüfungen ausführen**

Run: `cargo fmt --check --all`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo test --locked --workspace`, `python scripts/openapi.py --check`; in `frontend/`: `npm run format:check`, `npm run lint`, `npm run check`, `npm run test:coverage`, `npm run build`
Expected: PASS, `docs/openapi.json` unverändert

- [ ] **Step 7: Von Hand prüfen**

In Chrome bei 375 × 812 und 1280 × 900, hell und dunkel: Kennzeichen auf echtem Cover, Platzhalter, fehlendem Heft und Ersatzcover; Filterfeld öffnen und schließen; langsames Tippen im Titelfeld.

- [ ] **Step 8: Commit** `Chore: Cover the collection page in browser tests and documentation`

## Abschluss

PR-Titel: `Fix: Make the whole collection reachable and its filters usable on phones`. Der Text nennt die sechs Issues mit `Closes #186`, `Closes #187`, `Closes #200`, `Closes #203`, `Closes #219` und `Closes #220`, dazu: keine Migration, keine Konfiguration, alte Links mit `page` beginnen vorn. Pushen und den PR öffnen erst nach Freigabe durch Holger, weil ein Merge nach Produktion deployt.
