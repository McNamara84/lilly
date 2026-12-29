# Umsetzungsplan: „Ein Heft ansehen und bearbeiten“

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Ziel:** Mitglieder bearbeiten ein Heft mit Maus, Tastatur und Handy, ohne versehentlich etwas anzulegen, zu löschen oder zu verlieren, und erreichen von jedem Heft aus Bewertungen und Kommentare.

**Architektur:** Das Detailfenster wird ein nativer `<dialog>`, der einen eigenen Eintrag im Browserverlauf bekommt. Ein gemeinsamer Rückfrage-Dialog sichert alle endgültigen Aktionen ab. Für Tausche, bei denen nur eine Seite den Erhalt bestätigt hat, gibt es zwei neue Admin-Routen. Fotos verkleinert der Browser vor dem Hochladen.

**Technik:** Svelte 5 (Runes), SvelteKit 3.7, Tailwind 4, Vitest, Playwright, Rust/Axum, SQLx, MariaDB 13.1.2

**Vorgabe:** die fünf Issues und der Abschnitt [Entscheidungen](#entscheidungen)

| Issue | Inhalt | Aufgabe |
|---|---|---|
| [#194](https://github.com/McNamara84/lilly/issues/194) `UX-005` | Detailfenster als zugänglicher Dialog mit Schließen-Knopf | 2, 3, 4 |
| [#193](https://github.com/McNamara84/lilly/issues/193) `SV-017` | Kein zweites Exemplar durch Doppelklick | 5 |
| [#195](https://github.com/McNamara84/lilly/issues/195) `UX-006` | Vor endgültigen Aktionen nachfragen | 1, 4, 5, 6, 7, 8 |
| [#189](https://github.com/McNamara84/lilly/issues/189) `CO-007` | Heftseiten verlinken | 9, 10 |
| [#204](https://github.com/McNamara84/lilly/issues/204) `FO-006` | Vorhandene Fotos auf dem Handy auswählen | 11 |

## Entscheidungen

Mit Holger am 29.12.2026 abgestimmt:

1. **Umfang:** Alle fünf Issues kommen in einen PR.
2. **Entfernen:** LILLY fragt immer nach und nennt, was verloren geht, zum Beispiel „die Notiz und 2 Fotos“. Das gilt auch, solange die Fotos noch nicht geladen sind.
3. **Ungespeicherte Änderungen:** Escape, Zurück, ein Klick daneben und der Wechsel zu einem anderen Exemplar führen zur Frage „Änderungen verwerfen?“. Ohne Änderungen schließt das Fenster sofort.
4. **Tauschabbruch:** Sobald eine Seite den Erhalt bestätigt hat, kann keine Seite mehr abbrechen.
5. **Hängender Tausch:** Unter „Admin“ kommt der Bereich „Tausche“ dazu. Er zeigt alle Tausche mit nur einer Bestätigung, die ältesten zuerst und ohne Nachrichten. Mitglieder melden sich über „Feedback“.
6. **Rechte der Admins:** Sie können einen solchen Tausch nur abbrechen, nicht abschließen. Die Hefte werden frei, beide Mitglieder erhalten eine Benachrichtigung und passen ihre Sammlung selbst an.

Beim Planen festgelegt, bitte beim Lesen prüfen:

7. **Zwei Knöpfe für Fotos:** Issue 204 geht davon aus, dass Handys ohne `capture` Kamera und Galerie anbieten. In Chrome ab Android 14 fehlt dann laut mehreren Berichten oft die Kamera. Auf Geräten mit Touchscreen gibt es deshalb „Foto aufnehmen“ und „Fotos auswählen“, sonst nur „Fotos auswählen“.
8. **Wechsel zu „Gesucht“ löscht Fotos:** Das tut der Server schon heute, ohne Hinweis. Beim Speichern fragt LILLY künftig auch hier nach.
9. **Heftseite:** Sie bekommt dieselben Rückfragen beim Entfernen und beim Wechsel zu „Gesucht“, weil sie dieselben Aktionen anbietet.
10. **Zurück von der Heftseite:** Der Link „Bewertungen und Kommentare“ ersetzt den Verlaufseintrag des Detailfensters. Einmal Zurück führt so in die Sammlung.
11. **Vorheriges und nächstes Heft:** Beide stammen aus derselben Auflage.
12. **Eigener Tausch:** Ein Admin darf auch einen Tausch beenden, an dem er selbst beteiligt ist. Sonst käme Holger als einziger Admin aus einem eigenen Tausch nicht heraus.
13. **Kein Zähler bei „Tausche“:** Eine einzelne Bestätigung ist oft normal, weil das zweite Paket noch unterwegs ist.
14. **Fehler beim Öffnen:** Lassen sich die Heftdetails in `/collection` nicht laden, erscheint die Meldung künftig über dem Raster. Bisher ist sie unsichtbar, weil sie im geschlossenen Fenster steht.

**Nicht enthalten:**

- Rückfrage beim Verlassen der Heftseite mit ungespeicherten Änderungen. Issue 195 verlangt sie nur für das Detailfenster.
- Warnung beim Schließen, während ein Foto hochlädt. Der Upload bricht wie bisher ab.
- Position in der Sammlung nach der Rückkehr von der Heftseite. Die Liste beginnt wie bisher oben.
- Die übrigen Browser-Rückfragen (`window.confirm`) bei Kommentaren, Meldungen, Abmelden und App-Update
- Seitennavigation der Serienseite ([#201](https://github.com/McNamara84/lilly/issues/201)), Platzhalter „Tausch-Verfügbarkeit“ ([#208](https://github.com/McNamara84/lilly/issues/208)), Hervorhebung in der Kopfzeile ([#217](https://github.com/McNamara84/lilly/issues/217)), neue Import-Adapter

## Global Constraints

- Branch `fix/issue-detail` in einem eigenen Worktree, abgezweigt von `origin/main` bei `25f25b7`.
- Code, Kommentare und Commits auf Englisch; Oberfläche und `docs/` auf Deutsch.
- Commit-Titel beginnen mit `Feature:`, `Fix:`, `Refactor:` oder `Chore:`.
- Svelte 5 Runes und TypeScript, keine Stores und kein `$:`. API-Aufrufe nur über `src/lib/api/`.
- Jeder Knopf einer Rückfrage nennt die Aktion. „OK“ und „Ja“ kommen nicht vor.
- WCAG 2.1 AA in beiden Themes.
- Neuer und geänderter Code erreicht mindestens 80 % Testabdeckung. „Trade completion“ ist ein kritischer Pfad.
- Keine Migration, keine neue Abhängigkeit, keine neue Konfiguration.
- Nach jeder API-Änderung `python scripts/openapi.py` ausführen und `docs/openapi.json` mit committen.
- Ein Merge nach `main` deployt nach Produktion.

**Tests vorbereiten:** Frontend-Befehle laufen in `frontend/`. Backend-Tests brauchen den Container und die drei Variablen aus [CONTRIBUTING.md](../CONTRIBUTING.md#development-environment). Ohne `DATABASE_URL` überspringen sie sich selbst und sind trotzdem grün. Die Browsertests passt erst Aufgabe 12 an; bis dahin schlagen einige fehl.

## Review Focus

1. **Die Fotoauswahl abbrechen:** Das `cancel`-Ereignis eines Dateifelds steigt im DOM auf und erreicht auch den Dialog. Das Detailfenster bleibt trotzdem offen. → Aufgabe 3
2. **Zurück in einer weit gescrollten Sammlung:** SvelteKit setzt dabei `page.url` neu. Die Liste lädt nicht neu, und die Position bleibt. → Aufgabe 4
3. **Mehrmals Escape mit ungespeicherter Notiz:** Chrome schließt einen Dialog irgendwann auch gegen den Willen der Seite. Die Notiz bleibt trotzdem erhalten. → Aufgabe 4
4. **Zweiter Klick eines Doppelklicks:** Er trifft nicht das Raster hinter dem gerade geschlossenen Fenster und öffnet kein anderes Heft. → Aufgabe 5
5. **Eine Seite bricht ab, während die andere bestätigt:** Genau eines von beidem gilt, und die andere Seite erfährt auf Deutsch, was passiert ist. → Aufgaben 6 und 7

## Dateien

| Datei | Aufgabe der Datei |
|---|---|
| `frontend/src/lib/components/ui/ConfirmDialog.svelte` (neu) | Rückfrage vor endgültigen Aktionen |
| `frontend/src/lib/utils/radio-group.ts` (neu) | Pfeiltasten in Auswahlgruppen |
| `frontend/src/lib/utils/history-layer.svelte.ts` (neu) | Verlaufseintrag, den „Zurück“ schließt |
| `frontend/src/lib/collection/removal.ts` (neu) | Texte zu verlorenen Notizen und Fotos |
| `frontend/src/lib/media/prepare-photo.ts` (neu) | Foto vor dem Hochladen verkleinern |
| `frontend/src/lib/components/navigation/ExploreNavigation.svelte` (neu) | Reiter Sammlungen, Serien, Statistik |
| `frontend/src/routes/admin/trades/+page.svelte` (neu) | Tausche mit nur einer Bestätigung |
| `frontend/src/lib/components/collection/IssueDetailSheet.svelte` | Dialog, Rückfragen, Sperre beim Speichern |
| `frontend/src/lib/components/media/PhotoUploader.svelte` | Zwei Knöpfe, Verkleinern, Fotoansicht, Anzahl melden |
| `frontend/src/routes/collection/+page.svelte`, `collection/add/+page.svelte` | Speichern und Fokus nach dem Schließen |
| `frontend/src/routes/issues/[id]/+page.svelte` | Rückfragen, Serie, Nachbarhefte |
| `frontend/src/routes/trades/[id]/+page.svelte`, `admin/series/+page.svelte` | Rückfragen |
| `backend/src/services/trades.rs`, `db/trade_workflow.rs`, `routes/trades.rs`, `models/trade_matching.rs` | Sperre und Admin-Routen |
| `backend/src/db/issues.rs`, `routes/series.rs`, `models/series.rs` | Nachbarhefte |

---

### Task 1: Rückfrage-Dialog

**Files:**
- Create: `frontend/src/lib/components/ui/ConfirmDialog.svelte`
- Test: `frontend/tests/confirm-dialog.test.ts`

**Interfaces:**
- Produces, wird zum Öffnen eingebunden und zum Schließen entfernt wie `ReportDialog.svelte`:

```ts
interface Props {
	heading: string;
	/** Names the action, never "OK". */
	confirm_label: string;
	cancel_label?: string; // 'Abbrechen'
	/** A rejection keeps the dialog open and shows its message. */
	onconfirm: () => void | Promise<void>;
	/** Also called after a successful confirmation. */
	onclose: () => void;
	children: Snippet;
}
```

- Testids: `confirm-dialog`, `confirm-button`, `cancel-button`, `confirm-error`

- [ ] **Step 1: Fehlschlagende Tests schreiben** (`stubDialogs()` aus `tests/fixtures/dialog.ts`)

- `role` ist `alertdialog`, der Name kommt aus `heading`, die Beschreibung aus `children`.
- Der Fokus liegt nach dem Öffnen auf „Abbrechen“.
- `onconfirm` läuft bei zwei schnellen Klicks nur einmal. Bis es fertig ist, sind beide Knöpfe deaktiviert, und Escape (`cancel`-Ereignis) schließt nicht.
- Nach Erfolg folgt `onclose` genau einmal.
- Lehnt `onconfirm` mit `new Error('Kein Netz')` ab, steht „Kein Netz“ in `confirm-error` mit `role="alert"`; der Dialog bleibt offen, `onclose` wird nicht aufgerufen.
- „Abbrechen“ und Escape rufen nur `onclose` auf.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/confirm-dialog.test.ts`
Expected: FAIL, das Modul fehlt

- [ ] **Step 3: `ConfirmDialog.svelte` umsetzen**

Aussehen und Aufbau wie `ReportDialog.svelte` (`showModal()` beim Einbinden, Knöpfe `btn variant-soft` und `btn variant-filled`). Immer über `element.close()` schließen und `onclose` erst im `close`-Ereignis aufrufen, sonst gibt der Browser den Fokus nicht zurück.

- [ ] **Step 4: Tests ausführen**

Run: `npx vitest run tests/confirm-dialog.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `Feature: Add a shared confirmation dialog`

---

### Task 2: Pfeiltasten in Auswahlgruppen

**Files:**
- Create: `frontend/src/lib/utils/radio-group.ts`
- Modify: `ConditionChips.svelte`, `CollectionFilterBar.svelte`, `IssueDetailSheet.svelte` (alle in `frontend/src/lib/components/collection/`), `frontend/src/routes/issues/[id]/+page.svelte`
- Test: `frontend/tests/radio-group.test.ts`, `collection-components.test.ts`, `collection-filter-bar.test.ts`

**Interfaces:**
- Produces: `radioGroupKeys(group: HTMLElement): () => void`, ein Attachment für das Element mit `role="radiogroup"`

- [ ] **Step 1: Fehlschlagende Tests schreiben**

| Taste | Ausgewählt | Ergebnis bei A, B, C (`aria-disabled`), D |
|---|---|---|
| Pfeil rechts, Pfeil runter | B | D ist ausgewählt und hat den Fokus |
| Pfeil rechts | D | A |
| Pfeil links, Pfeil hoch | A | D |
| Pos1 / Ende | B | A / D |
| Tab, Buchstaben | B | unverändert, `defaultPrevented` ist `false` |

Dazu je ein Test pro Gruppe: Nur die ausgewählte Option hat `tabindex="0"`, alle anderen `-1`. Im Statusfilter ohne Serie führt „Pfeil rechts“ von „Gesucht“ zu „Alle“, weil „Fehlend“ gesperrt ist.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/radio-group.test.ts tests/collection-components.test.ts tests/collection-filter-bar.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

`radioGroupKeys` sucht die `[role="radio"]` ohne `aria-disabled="true"`, ruft auf dem Ziel `click()` und `focus()` auf und hält selbst keinen Zustand. `tabindex` steht im Markup neben `aria-checked`. Die vier Gruppen binden es mit `{@attach radioGroupKeys}` ein. `ConditionChips` wird dafür von `<fieldset>` mit `aria-pressed` zu `role="radiogroup"` mit `role="radio"` und `aria-checked`; Name und Testids bleiben.

- [ ] **Step 4: Tests ausführen**

Run: `npx vitest run tests/radio-group.test.ts tests/collection-components.test.ts tests/collection-filter-bar.test.ts tests/issue-detail-sheet.test.ts tests/issue-detail-page.test.ts`
Expected: PASS, nachdem Tests mit `aria-pressed` am Zustand auf `aria-checked` umgestellt sind

- [ ] **Step 5: Commit** `Fix: Let arrow keys change status and condition`

---

### Task 3: Detailfenster und Fotoansicht als native Dialoge

**Files:**
- Modify: `IssueDetailSheet.svelte`, `PhotoUploader.svelte`, `frontend/src/app.css`, `frontend/src/routes/collection/+page.svelte`, `frontend/src/routes/collection/add/+page.svelte`
- Test: `frontend/tests/issue-detail-sheet.test.ts`, `photo-uploader.test.ts`, `collection-page.test.ts`, `collection-add-page.test.ts`

**Interfaces:**
- Consumes: `CoverGrid.focusItem(index: number)`, `collectionRowKey(entry)` aus `collection-list.svelte.ts`
- Produces: `requestClose(): void` im Detailfenster, über das jeder Weg zum Schließen läuft. Aufgabe 4 ergänzt dort die Rückfrage. Testid `sheet-close-button`; `detail-sheet-backdrop` entfällt.

- [ ] **Step 1: Fehlschlagende Tests für das Detailfenster schreiben**

- `issue-detail-sheet` ist ein `<dialog>`, `showModal` wurde einmal aufgerufen, sein Name kommt per `aria-labelledby` aus der Überschrift „Dunkle Zukunft“.
- `sheet-close-button` heißt „Heftdetails schließen“, ist das erste fokussierbare Element und ruft `onclose` einmal auf.
- Das `cancel`-Ereignis des Dialogs ruft `onclose` auf und ist `defaultPrevented`.

```ts
it('stays open when the file picker is cancelled', async () => {
	renderSheet();
	const picker = screen.getByTestId('photo-file-input');
	await fireEvent(picker, new Event('cancel', { bubbles: true }));
	expect(onclose).not.toHaveBeenCalled();
});

it('stays open when a text selection ends outside', async () => {
	renderSheet();
	const sheet = screen.getByTestId('issue-detail-sheet');
	await fireEvent.pointerDown(screen.getByTestId('notes-textarea'));
	await fireEvent.click(sheet); // The browser reports the common ancestor.
	expect(onclose).not.toHaveBeenCalled();

	await fireEvent.pointerDown(sheet);
	await fireEvent.click(sheet);
	expect(onclose).toHaveBeenCalledOnce();
});
```

- [ ] **Step 2: Fehlschlagende Tests für Fokus und Fotoansicht schreiben**

- `/collection`: Nach dem Schließen liegt der Fokus auf der Karte des geöffneten Eintrags. Nach dem Entfernen liegt er auf der Karte an derselben Stelle, beim letzten Eintrag auf der vorherigen, bei leerer Liste auf `collection-title`.
- `/collection`: Verschwindet die Karte erst durch die Erneuerung der Liste, etwa im Filter „Doppelt“ nach dem Wechsel zu „Vorhanden“, erhält danach ebenfalls das Nachbarheft den Fokus. Hat das Mitglied inzwischen etwas anderes angewählt, bleibt der Fokus dort.
- `/collection`: Scheitert `fetchIssue`, steht die Meldung in `collection-error`.
- `/collection/add`: Der Fokus liegt wieder auf der Zelle, die das Fenster geöffnet hat.
- `photo-dialog` ist ein `<dialog>`. Sein `cancel`-Ereignis schließt nur die Fotoansicht.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/issue-detail-sheet.test.ts tests/photo-uploader.test.ts tests/collection-page.test.ts tests/collection-add-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Detailfenster umbauen**

- `<dialog class="sheet …" {@attach (element) => element.showModal()}>`, darin ein Element, das den ganzen Dialog füllt. So ist `event.target` nur bei einem Klick daneben der Dialog selbst. Schließen, wenn `pointerdown` und `click` beide den Dialog treffen.
- `oncancel` reagiert nur bei `event.target === event.currentTarget`. Der Tastaturhandler am Fenster entfällt.
- Der Schließen-Knopf (✕) steht im DOM zuerst und bleibt beim Scrollen im Fenster oben rechts sichtbar.
- Maße und Lage bleiben: unten mit höchstens `85dvh` auf dem Handy, rechts mit 420 px ab `md`.
- `app.css`: `:root:has(dialog.sheet[open])` scrollt nicht, und die Breite der Seite springt dabei nicht (`scrollbar-gutter: stable`). Das Fenster selbst erhält `overscroll-behavior: contain`.

- [ ] **Step 5: Fotoansicht umbauen**

`photo-dialog` wird ein `<dialog>` mit `showModal()`. Schließen über `element.close()`. Die eigene Fokusfalle (`handlePhotoDialogKeydown`), `viewerReturnFocus` und der Effekt für den ersten Fokus entfallen.

- [ ] **Step 6: Fokus in beiden Seiten setzen**

`/collection` merkt sich beim Öffnen `openedIndex` und nutzt `focusNear(row: CollectionEntry, index: number): void`. Es läuft beim Schließen und noch einmal nach `list.refresh()`, dann aber nur, wenn `document.activeElement` der `body` ist, wie in `loadMore`. `collection-title` erhält `tabindex="-1"`.

- [ ] **Step 7: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 8: Commit** `Fix: Make the issue details a real modal dialog`

---

### Task 4: Zurück-Taste und ungespeicherte Änderungen

**Files:**
- Create: `frontend/src/lib/utils/history-layer.svelte.ts`
- Modify: `frontend/src/app.d.ts`, `frontend/test-support/navigation.svelte.ts`, `IssueDetailSheet.svelte`, `frontend/src/routes/collection/+page.svelte`
- Test: `frontend/tests/history-layer.test.ts`, `issue-detail-sheet.test.ts`, `collection-page.test.ts`

**Interfaces:**
- Consumes: `ConfirmDialog` (Aufgabe 1), `requestClose()` (Aufgabe 3)
- Produces:

```ts
// app.d.ts
interface PageState {
	/** Identifies the open layer that this history entry belongs to. */
	layer?: string;
}

// history-layer.svelte.ts, call while a component is initialised
export interface HistoryLayer {
	/** Adds an entry to the history. Waits for a running `leave`. */
	enter(): Promise<void>;
	/** Goes back if the entry is the current one, otherwise does nothing. */
	leave(): Promise<void>;
}
export function createHistoryLayer(onback: () => void): HistoryLayer;
```

- `test-support/navigation.svelte.ts` erhält `testGoto(url, options)` und `pressBack()`. Beide führen `testPage.state` nach. Beim Zurückgehen liefert `testPage.url` wie in SvelteKit ein neues Objekt mit gleichem Inhalt; bisher ist es immer dasselbe.

- [ ] **Step 1: Fehlschlagende Tests für den Verlauf schreiben**

- `enter()` ruft `goto` einmal mit `{ shallow: true, state: { layer: <token> } }` auf. Jeder Aufruf nutzt ein neues Token.
- Zurück nach `enter()` ruft `onback` einmal auf.
- `leave()` geht einmal zurück und ruft `onback` nicht auf. Ein zweites `leave()` bewirkt nichts.
- `leave()` bewirkt nichts, wenn inzwischen eine andere Seite im Verlauf liegt.
- `enter()` direkt nach `leave()` wartet, bis das Zurückgehen angekommen ist. Danach ist der neue Eintrag aktiv, `onback` lief nicht.

- [ ] **Step 2: Fehlschlagende Tests für das Detailfenster schreiben**

- Ohne Änderung schließt Zurück das Fenster.
- Mit geänderter Notiz fragen Schließen-Knopf, `cancel`, Klick daneben, Zurück, `edition-entry-option` und `add-copy-button` jeweils „Änderungen verwerfen?“. „Weiter bearbeiten“ lässt Notiz, Exemplar und Fenster unverändert, „Verwerfen“ führt die Aktion aus.
- Nach Zurück und „Weiter bearbeiten“ fragt ein weiteres Zurück erneut.
- Ein `close`-Ereignis trotz geänderter Notiz öffnet den Dialog mit `showModal` wieder, zeigt die Frage und behält die Notiz. Ohne Änderung ruft es `onclose` auf.

```ts
it('keeps the loaded entries when going back closes the details', async () => {
	await openFirstEntry();
	const requests = mockFetchCollection.mock.calls.length;
	await pressBack();
	expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument();
	expect(mockFetchCollection).toHaveBeenCalledTimes(requests);
});
```

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/history-layer.test.ts tests/issue-detail-sheet.test.ts tests/collection-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- `createHistoryLayer` beobachtet `page.state.layer` in einem Effekt. Das Token kommt aus `crypto.randomUUID()`, weil alte Einträge ein Neuladen überstehen. Ziel von `goto` ist die aktuelle Adresse; die ESLint-Regel `svelte/no-navigation-without-resolve` braucht dort wie in `collection/add` eine begründete Ausnahme.
- Das Detailfenster ruft `enter()` auf, wenn `issue` gesetzt wird, und `leave()`, wenn es wieder `null` ist. Das deckt jeden Weg zum Schließen ab.
- `guard(action: () => void)` führt `action` ohne Änderungen sofort aus, sonst nach „Verwerfen“. `requestClose()` und beide Wechsel zwischen Exemplaren nutzen es. Bei Zurück mit Änderungen folgt zuerst wieder `enter()`.
- `ConfirmDialog` steht neben dem Detailfenster, nicht darin: Überschrift „Änderungen verwerfen?“, Text „Deine Änderungen an diesem Heft sind noch nicht gespeichert.“, Knöpfe „Weiter bearbeiten“ und „Verwerfen“.
- In `/collection` hängt der Effekt, der die Liste lädt, an der abgeleiteten Zeichenkette der Suchparameter statt an `page.url`.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3, dazu `tests/collection-add-page.test.ts`
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Close the issue details with the back button and keep unsaved input`

---

### Task 5: Doppelklick sperren und beim Entfernen nachfragen

**Files:**
- Create: `frontend/src/lib/collection/removal.ts`
- Modify: `IssueDetailSheet.svelte`, `PhotoUploader.svelte`, `frontend/src/routes/collection/+page.svelte`, `collection/add/+page.svelte`, `issues/[id]/+page.svelte`
- Test: `frontend/tests/removal.test.ts`, `issue-detail-sheet.test.ts`, `photo-uploader.test.ts`, `collection-page.test.ts`, `collection-add-page.test.ts`, `issue-detail-page.test.ts`

**Interfaces:**
- Consumes: `ConfirmDialog`
- Produces:

```ts
// removal.ts; `photos` is null while the number is unknown
export function photoLoss(photos: number | null): string;
export function removalLoss(notes: string | null, photos: number | null): string;

// PhotoUploader
onphotoschange?: (count: number | null) => void;

// IssueDetailSheet; both reject if nothing was stored. The property `error` is gone.
onsave: (data: CollectionEntryForm) => Promise<void>;
ondelete?: () => Promise<void>;
```

- [ ] **Step 1: Fehlschlagende Tests für die Texte schreiben**

| Notiz | Fotos | `removalLoss` |
|---|---|---|
| ja | 2 | Damit gehen die Notiz und 2 Fotos verloren. |
| ja | 0 | Damit geht die Notiz verloren. |
| ja | `null` | Damit gehen die Notiz und eigene Fotos, falls vorhanden, verloren. |
| nein | 1 | Damit geht 1 Foto verloren. |
| nein | 2 | Damit gehen 2 Fotos verloren. |
| nein | `null` | Damit gehen eigene Fotos, falls vorhanden, verloren. |
| nein | 0 | Der Eintrag hat keine Notiz und keine Fotos. |

`photoLoss` liefert „1 Foto wird gelöscht.“, „2 Fotos werden gelöscht.“ und „Eigene Fotos werden gelöscht, falls vorhanden.“

- [ ] **Step 2: Fehlschlagende Tests für das Detailfenster schreiben**

```ts
it('adds one copy on a double click', async () => {
	const saving = Promise.withResolvers<void>();
	const onsave = vi.fn(() => saving.promise);
	renderNewEntry({ onsave, onclose });
	const button = screen.getByTestId('save-button');
	await userEvent.dblClick(button);
	expect(onsave).toHaveBeenCalledOnce();
	expect(button).toBeDisabled();
	expect(button).toHaveTextContent('Wird gespeichert …');
	saving.resolve();
	await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
});
```

- Dasselbe mit zweimal Enter auf dem Knopf.
- Antwortet `onsave` sofort, schließt das Fenster frühestens nach 300 ms. Bis dahin sind auch „Entfernen“, `edition-entry-option` und `add-copy-button` deaktiviert, und Escape bewirkt nichts.
- Lehnt `onsave` ab, steht die Meldung in `sheet-error`, das Fenster bleibt mit den Eingaben offen, der Knopf ist wieder aktiv und hat den Fokus.
- „+ Weiteres Exemplar“ und danach „Hinzufügen“ ruft `onsave` ein zweites Mal auf.
- „Entfernen“ fragt „Eintrag entfernen?“ mit „Eintrag entfernen“ und „Abbrechen“. Der Text nennt Serie, Nummer, Exemplar und `removalLoss` mit der gespeicherten, nicht der getippten Notiz.
- Bei Status „Gesucht“ zählt die Zahl der Fotos als 0, weil Wünsche keine haben. Solange die Fotos laden oder offline sind, gilt `null`.
- Lehnt `ondelete` ab, steht die Meldung in `confirm-error`.
- Ein vorhandenes Exemplar mit 2 Fotos auf „Gesucht“ speichern fragt „Fotos löschen?“ mit „2 Fotos werden gelöscht.“ und dem Knopf „Speichern und Fotos löschen“. Ohne Fotos folgt keine Frage.

- [ ] **Step 3: Fehlschlagende Tests für Fotos und Seiten schreiben**

- `onphotoschange` meldet `null` beim Laden, offline und nach einem Fehler, sonst die Anzahl, auch nach Hochladen und Löschen.
- Ein Foto löschen fragt im `ConfirmDialog` „Foto löschen?“ mit dem Knopf „Foto löschen“. `window.confirm` wird nicht aufgerufen.
- `/collection` und `/collection/add`: Ein Doppelklick auf „Hinzufügen“ ruft `addToCollection` einmal auf, auch wenn der Eintrag offline entsteht.
- `/issues/[id]`: „Entfernen“ und der Wechsel zu „Gesucht“ stellen dieselben Fragen.

- [ ] **Step 4: Tests ausführen**

Run: `npx vitest run tests/removal.test.ts tests/issue-detail-sheet.test.ts tests/photo-uploader.test.ts tests/collection-page.test.ts tests/collection-add-page.test.ts tests/issue-detail-page.test.ts`
Expected: FAIL

- [ ] **Step 5: Umsetzen**

- `MIN_PENDING_MS = 300` und `pending: 'save' | 'delete' | null` im Detailfenster. Nach Erfolg ruft es selbst `onclose` auf, ohne Frage nach Änderungen.
- `handleSave` und `handleDelete` beider Seiten speichern, passen die Liste an und lassen Fehler durch. Sie rufen `closeSheet()` nicht mehr auf.
- Nach dem Wechsel zu „Gesucht“ verschwindet der `PhotoUploader`. Das Detailfenster behält die letzte gemeldete Anzahl, bis ein anderes Exemplar gewählt wird.
- Der `ConfirmDialog` für Fotos steht im `PhotoUploader`. Seine `cancel`- und `close`-Ereignisse steigen nicht auf.

- [ ] **Step 6: Tests ausführen**

Run: wie Step 4
Expected: PASS

- [ ] **Step 7: Commit** `Fix: Store a copy once and ask before removing it`

---

### Task 6: Tauschabbruch sperren, Ausweg für Admins

**Files:**
- Modify: `backend/src/services/trades.rs`, `backend/src/db/trade_workflow.rs`, `backend/src/models/trade_matching.rs`, `backend/src/routes/trades.rs`, `docs/openapi.json`
- Test: `backend/src/db/trade_matching.rs`

**Interfaces:**
- Consumes: `count_completion_confirmations`, `cancel_trade(connection, trade_id, reason)`, `insert_notification`, Testhelfer `accepted_trade`, `trade_status`, `trade_notification_count`, `collection_entry_count`
- Produces:

```rust
// models/trade_matching.rs, time fields annotated like in TradeResponse
pub struct OneSidedTrades {
    /// Number of all such trades, also of those beyond the returned ones.
    pub total: u32,
    /// Oldest confirmation first, at most 100.
    pub trades: Vec<OneSidedTrade>,
}
pub struct OneSidedTrade {
    pub id: u32,
    pub confirmed_by: String,
    pub waiting_for: String,
    pub issue_count: u32,
    pub accepted_at: chrono::NaiveDateTime,
    pub confirmed_at: chrono::NaiveDateTime,
}

// services/trades.rs
pub async fn list_one_sided(pool: &MySqlPool) -> Result<OneSidedTrades, AppError>;
pub async fn cancel_one_sided(pool: &MySqlPool, trade_id: u32) -> Result<(), AppError>;
```

- `GET /api/v1/admin/trades` und `POST /api/v1/admin/trades/{id}/cancel` (204), Tag `admin`, Extraktor `AdminUser`
- Codes: `409 trade_receipt_confirmed` beim Abbruch durch ein Mitglied, `409 trade_not_one_sided` beim Abbruch durch Admins, Abbruchgrund `cancelled_by_admin`

- [ ] **Step 1: Fehlschlagende Tests schreiben**

- `confirmed_receipt_blocks_cancelling_for_both_sides`: Nach `complete_trade` durch `partner` liefert `cancel_trade` für `owner` und `partner` `trade_receipt_confirmed`. Der Status bleibt `accepted`, es gibt keine Benachrichtigung `trade_cancelled`. Danach kann `owner` noch abschließen.
- `cancelling_and_confirming_at_once_leaves_one_outcome`: `tokio::join!` aus Abbruch durch `owner` und Bestätigung durch `partner`, 10 Durchläufe. Entweder `cancelled` und die Bestätigung scheitert mit `invalid_trade_transition`, oder `accepted` und der Abbruch scheitert mit `trade_receipt_confirmed`.
- `admin_ends_a_one_sided_trade_and_frees_the_copies`: Status `cancelled`, Grund `cancelled_by_admin`, beide Mitglieder haben genau eine Benachrichtigung `trade_cancelled` ohne Akteur, die Einträge beider Sammlungen sind unverändert und lassen sich wieder ändern. Ein zweiter Aufruf gelingt und benachrichtigt nicht erneut.
- `admin_cannot_end_other_trades`: ohne Bestätigung und nach Abschluss `trade_not_one_sided`, unbekannte ID `404`.
- `one_sided_trades_are_listed_oldest_first`: Tausche ohne Bestätigung, abgeschlossene und abgebrochene fehlen; Namen, `issue_count` und `total` stimmen.

- [ ] **Step 2: Tests ausführen**

Run: `cargo test --locked -p lilly-backend trade_matching`
Expected: FAIL, die Funktionen fehlen

- [ ] **Step 3: Umsetzen**

- `cancel_trade_once` prüft bei `accepted` nach dem Sperren der Zeile `count_completion_confirmations`. Vorgeschlagene Tausche und die Kontolöschung (`cancel_open_trades`) bleiben unverändert.
- Neu in `trade_workflow.rs`: `lock_trade(transaction, trade_id) -> Option<TradeRecord>` ohne Teilnehmer und `find_one_sided_trades(pool, limit)`. Eine Verknüpfung von `accepted` mit `trade_completion_confirmations` genügt, weil die zweite Bestätigung den Status in derselben Transaktion ändert.
- `cancel_one_sided` läuft über `retry_transaction` und benachrichtigt beide mit dem vorhandenen Schlüssel `trade:{id}:cancelled`; er ist je Mitglied eindeutig.
- Die Beschreibungen der Routen nennen die neuen Regeln.

- [ ] **Step 4: Tests ausführen und Schnittstelle erneuern**

Run: `cargo test --locked -p lilly-backend trade`, `cargo test --locked -p lilly-backend openapi`, `python scripts/openapi.py`
Expected: PASS; `every_registered_admin_operation_enforces_roles_and_documented_errors` erfasst die neuen Routen von selbst; `docs/openapi.json` ist geändert

- [ ] **Step 5: Commit** `Feature: Keep confirmed trades open and let admins end them`

---

### Task 7: Rückfragen auf der Tauschseite

**Files:**
- Modify: `frontend/src/routes/trades/[id]/+page.svelte`
- Test: `frontend/tests/trade-detail-page.test.ts`

**Interfaces:**
- Consumes: `ConfirmDialog`, die Codes aus Aufgabe 6 (`error.code` aus `lib/api/trades.ts`)
- Produces: Testids `cancel-trade-button`, `trade-locked-hint`, `trade-ended-by-admin`

- [ ] **Step 1: Fehlschlagende Tests schreiben**

Beide Aktionen rufen die API erst nach der Rückfrage auf, „Abbrechen“ ruft sie nie auf. Texte:

| Fall | Überschrift | Text | Knöpfe |
|---|---|---|---|
| Erhalt, als Erste | Erhalt bestätigen? | Das lässt sich nicht zurücknehmen. Danach kann keine Seite den Tausch mehr abbrechen. Die Sammlungen ändern sich, sobald auch {Name} bestätigt hat. | Erhalt bestätigen / Abbrechen |
| Erhalt, als Zweite | Erhalt bestätigen? | Das lässt sich nicht zurücknehmen. {Name} hat schon bestätigt, deshalb ändern sich jetzt beide Sammlungen. Deine abgegebenen Exemplare werden samt Notizen und Fotos entfernt. | Erhalt bestätigen / Abbrechen |
| Abbruch, vorgeschlagen | Tausch abbrechen? | Der Tausch endet für euch beide, und ihr könnt euch dazu nicht mehr schreiben. Eure Sammlungen bleiben unverändert. | Tausch abbrechen / Tausch behalten |
| Abbruch, angenommen | Tausch abbrechen? | wie oben, dazu: Falls schon Hefte unterwegs sind, sprecht euch vorher ab. | Tausch abbrechen / Tausch behalten |

- Nach der ersten Bestätigung, egal von wem, fehlt `cancel-trade-button`. `trade-locked-hint` lautet: „Der Erhalt ist schon bestätigt, deshalb lässt sich der Tausch nicht mehr abbrechen. Kommt ihr nicht weiter, schreib über ‚Feedback‘ an die Administration und nenne Tausch Nr. 17.“
- Bei `cancellation_reason: 'cancelled_by_admin'` steht in `trade-ended-by-admin`: „Die Administration hat diesen Tausch beendet. Eure Sammlungen wurden nicht angepasst. Trage erhaltene und abgegebene Hefte bitte selbst ein.“
- Scheitert der Abbruch mit `trade_receipt_confirmed`, lädt die Seite den Tausch neu, die Rückfrage schließt, und die Meldung lautet: „{Name} hat den Erhalt gerade bestätigt. Der Tausch lässt sich nicht mehr abbrechen.“
- Scheitert eine Aktion mit `invalid_trade_transition`, lädt die Seite ebenso neu: „Der Tausch hat sich inzwischen geändert.“
- Andere Fehler stehen in der Rückfrage.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/trade-detail-page.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

„Tausch annehmen“ bleibt ohne Rückfrage, weil sich ein angenommener Tausch noch abbrechen lässt.

- [ ] **Step 4: Tests ausführen**

Run: `npx vitest run tests/trade-detail-page.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `Fix: Explain the consequence before a trade is cancelled or confirmed`

---

### Task 8: Admin-Seite „Tausche“ und Rückfrage beim Deaktivieren

**Files:**
- Create: `frontend/src/routes/admin/trades/+page.svelte`
- Modify: `frontend/src/lib/api/admin.ts`, `frontend/src/routes/admin/+layout.svelte`, `frontend/src/routes/admin/series/+page.svelte`
- Test: `frontend/tests/admin-trades-page.test.ts`, `admin-api.test.ts`, `admin-layout.test.ts`, `admin-series-page.test.ts`

**Interfaces:**
- Consumes: die Routen aus Aufgabe 6, `ConfirmDialog`
- Produces: `fetchOneSidedTrades(): Promise<OneSidedTrades>`, `cancelOneSidedTrade(id: number): Promise<void>`; Testids `admin-nav-trades`, `one-sided-trade`, `end-trade-button`

- [ ] **Step 1: Fehlschlagende Tests schreiben**

- Jeder Eintrag zeigt „Tausch Nr. 17“, „Anna hat den Erhalt am 03.12.2026 bestätigt.“, „Es fehlt die Bestätigung von Ben.“, die Zahl der Hefte und das Datum der Annahme.
- Leere Liste: „Zurzeit wartet kein Tausch auf eine zweite Bestätigung.“ Bei mehr als 100: „100 von 130 Tauschen“.
- „Tausch beenden“ fragt „Tausch Nr. 17 beenden?“ mit dem Text „Der Tausch wird für beide abgebrochen. Ihre Hefte sind wieder frei, und beide erhalten eine Benachrichtigung. Die Sammlungen ändern sich nicht. Danach können sich beide dort nicht mehr schreiben.“ Nach Erfolg verschwindet der Eintrag.
- `trade_not_one_sided` lädt die Liste neu und meldet: „Dieser Tausch wartet nicht mehr auf eine Bestätigung.“
- `admin/series`, Serie: „‚Maddrax‘ deaktivieren?“, „Die Serie verschwindet für alle Mitglieder aus Sammlung, Suche, Listen und Tausch. Ihre Einträge bleiben gespeichert und erscheinen wieder, wenn du die Serie nach einer Importprüfung erneut veröffentlichst.“, Knopf „Serie deaktivieren“.
- `admin/series`, Auflage: „‚2. Auflage‘ von ‚John Sinclair‘ deaktivieren?“, derselbe Text mit „Die Auflage“, Knopf „Auflage deaktivieren“.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/admin-trades-page.test.ts tests/admin-api.test.ts tests/admin-layout.test.ts tests/admin-series-page.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

Aufbau der Seite wie `routes/admin/reports/+page.svelte`, aber mit eigenem Zustand statt eines gemeinsamen Moduls, weil die Navigation keine Zahl zeigt.

- [ ] **Step 4: Tests ausführen**

Run: wie Step 2
Expected: PASS

- [ ] **Step 5: Commit** `Feature: List trades with one confirmation for admins`

---

### Task 9: Heftseite mit Serie und Nachbarheften verbinden

**Files:**
- Modify: `backend/src/db/issues.rs`, `backend/src/models/series.rs`, `backend/src/routes/series.rs`, `docs/openapi.json`, `frontend/src/lib/api/series.ts`, `frontend/src/routes/issues/[id]/+page.svelte`
- Test: `backend/src/db/issues.rs`, `frontend/tests/issue-detail-page.test.ts`

**Interfaces:**
- Produces:

```rust
pub struct IssueNeighbour { pub id: u32, pub issue_number: u32, pub issue_number_end: Option<u32> }

/// Only for the single issue, so that lists and the offline copy stay as they are.
pub struct IssueDetailResponse {
    #[serde(flatten)]
    pub issue: IssueResponse,
    pub previous: Option<IssueNeighbour>,
    pub next: Option<IssueNeighbour>,
}

/// Previous and next issue of the same edition.
pub async fn find_neighbours(pool: &MySqlPool, issue_id: u32)
    -> Result<(Option<IssueNeighbour>, Option<IssueNeighbour>), sqlx::Error>;
```

- `Issue` in `series.ts` erhält `previous?: IssueNeighbour | null` und `next?: IssueNeighbour | null`. Testids `issue-series-link`, `previous-issue-link`, `next-issue-link`

- [ ] **Step 1: Fehlschlagende Tests schreiben**

- Backend `neighbours_stay_within_the_edition_and_skip_gaps`: Auflage mit den Nummern 1, 3 und dem Doppelheft 4/5, dazu eine zweite Auflage mit Nummer 2. Nummer 3 liefert 1 und 4/5, Nummer 1 kein vorheriges, das Doppelheft kein nächstes Heft.
- Frontend: `issue-series-link` führt zu `/series/maddrax`, bei einer weiteren Auflage zu `/series/john-sinclair?edition=2`. Lädt die Serie nicht, führt er mit dem Text „Alle Serien“ zu `/series`.
- Die Nachbarn heißen „← Heft #41“ und „Heft #43 →“. Ohne Angabe, etwa offline, fehlen sie.

- [ ] **Step 2: Tests ausführen**

Run: `cargo test --locked -p lilly-backend neighbours`, `npx vitest run tests/issue-detail-page.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

Zwei Abfragen mit `LIMIT 1` über den eindeutigen Index `(edition_id, issue_number)`. Auf der Heftseite stehen die Links in `<nav aria-label="Hefte der Serie">` über der Überschrift. `loadSeriesName` merkt sich künftig die ganze Serie statt nur des Namens.

- [ ] **Step 4: Tests ausführen und Schnittstelle erneuern**

Run: wie Step 2, dazu `python scripts/openapi.py` und `npx vitest run tests/api-contract.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `Feature: Connect issue pages with their series and neighbours`

---

### Task 10: Heftseiten überall verlinken

**Files:**
- Create: `frontend/src/lib/components/navigation/ExploreNavigation.svelte`
- Modify: `IssueDetailSheet.svelte`, `frontend/src/lib/components/trade/TradeMatchCard.svelte`, in `frontend/src/routes/`: `explore/+layout.svelte`, `series/+page.svelte`, `series/[slug]/+page.svelte`, `users/[id]/collection/+page.svelte`, `shared/[token]/+page.svelte`, `trades/[id]/+page.svelte`, `trades/offers/+page.svelte`, `trades/wanted/+page.svelte`
- Test: `issue-detail-sheet.test.ts`, `explore-pages.test.ts`, `series-slug-page.test.ts` und die vorhandenen Tests der übrigen Seiten

**Interfaces:**
- Consumes: `guard(action)` aus Aufgabe 4
- Produces: Testid `issue-page-link` im Detailfenster

- [ ] **Step 1: Fehlschlagende Tests schreiben**

- Detailfenster: „Bewertungen und Kommentare“ führt zu `/issues/42`. Ein einfacher Klick ruft `goto('/issues/42', { replace: true })` auf. Mit geänderter Notiz kommt vorher die Frage nach den Änderungen. Klicks mit Strg, Cmd, Umschalt oder mittlerer Taste bleiben dem Browser überlassen.
- `/series/[slug]`: Jede `issue-card` ist ein Link zu `/issues/{id}` und nennt Nummer und Titel.
- Öffentliche Sammlung und geteilte Liste: Der Titel jedes Eintrags führt zu `/issues/{issue_id}`. Dasselbe gilt für `/trades/[id]`, `/trades/offers` und `/trades/wanted`.
- `TradeMatchCard`: Der Link „Details“ mit dem Namen „Details zu Heft #42: Dunkle Zukunft“ steht neben dem `<label>`, nicht darin. Ein Klick darauf ändert die Auswahl nicht.
- `ExploreNavigation` zeigt „Sammlungen“, „Serien“ und „Statistik“. Auf `/series` und `/series/maddrax` hat „Serien“ `aria-current="page"`.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/issue-detail-sheet.test.ts tests/explore-pages.test.ts tests/series-slug-page.test.ts`, dazu die Tests der geänderten Seiten
Expected: FAIL

- [ ] **Step 3: Umsetzen**

`explore/+layout.svelte` nutzt `ExploreNavigation`, ebenso beide Serienseiten. Diese bleiben offline erreichbar und kommen nicht unter `OnlineOnly`. Links liegen nie in `<label>` oder in anderen Links.

- [ ] **Step 4: Alle Frontend-Tests ausführen**

Run: `npm run test`, `npm run check`
Expected: PASS

- [ ] **Step 5: Commit** `Feature: Link issue pages from every place that shows an issue`

---

### Task 11: Fotos aufnehmen oder auswählen und verkleinern

**Files:**
- Create: `frontend/src/lib/media/prepare-photo.ts`
- Modify: `PhotoUploader.svelte`, `frontend/src/routes/profile/+page.svelte`
- Test: `frontend/tests/prepare-photo.test.ts`, `photo-uploader.test.ts`, `profile-page.test.ts`

**Interfaces:**
- Consumes: `PhotoPolicy` aus `lib/api/media.ts` (`max_edge` 2048, `max_upload_bytes` 5 MiB, `max_photos` 4)
- Produces: `preparePhoto(file: File, policy: PhotoPolicy): Promise<File>`; Testids `photo-camera-input`, `photo-camera-button`, `profile-avatar-camera-input`

- [ ] **Step 1: Fehlschlagende Tests für `preparePhoto` schreiben** (`createImageBitmap` und Canvas ersetzt)

| Datei | Ergebnis |
|---|---|
| JPEG 4080 × 3072, 7 MiB, `IMG_1.jpg` | JPEG 2048 × 1542, `IMG_1.jpg` |
| PNG 3000 × 6000, 2 MiB, `scan.png` | JPEG 1024 × 2048 auf weißem Grund, `scan.jpg` |
| JPEG 1600 × 1200, 6 MiB | JPEG 1600 × 1200, neu komprimiert |
| JPEG 1600 × 1200, 1 MiB | dieselbe Datei |
| `image/heic` oder nicht lesbar | dieselbe Datei, damit die vorhandenen Meldungen greifen |

- [ ] **Step 2: Fehlschlagende Tests für die Oberfläche schreiben**

- `photo-file-input` und `profile-avatar-input` haben kein `capture`. `photo-file-input` hat `multiple`.
- `photo-camera-input` hat `capture="environment"` und kein `multiple`, `profile-avatar-camera-input` hat `capture="user"`. Ihre Knöpfe „Foto aufnehmen“ sind nur bei `pointer: coarse` sichtbar.
- Ein Foto mit 7 MiB wird verkleinert hochgeladen, auch als Avatar. Bis dahin steht dort „IMG_1.jpg wird vorbereitet …“, und eine zweite Auswahl startet nichts.
- Fünf Dateien bei zwei freien Plätzen: Zwei werden hochgeladen, die Meldung lautet am Ende „2 Fotos wurden hochgeladen. 3 Fotos wurden nicht übernommen, weil nur 2 Plätze frei waren.“
- Drei Dateien, die mittlere unlesbar: Zwei werden hochgeladen, die Meldung nennt am Ende auch den Fehler der dritten.
- Wechselt das Exemplar während der Vorbereitung, wird nichts hochgeladen.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/prepare-photo.test.ts tests/photo-uploader.test.ts tests/profile-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- `preparePhoto` liest mit `createImageBitmap(file, { imageOrientation: 'from-image' })`, zeichnet mit `imageSmoothingQuality = 'high'` und schreibt JPEG mit Qualität 0,9. Danach `bitmap.close()`. Immer nur ein Foto gleichzeitig, damit der Speicher auf Handys reicht.
- Die Prüfung der Dateigröße folgt erst nach der Vorbereitung.
- `uploadFiles` sammelt Ergebnisse und Fehler und zeigt am Ende eine Meldung; `kind` ist `error`, sobald ein Foto fehlt. Bei einem einzelnen Foto bleibt der bisherige Text.
- Der Hinweis unter dem Knopf lautet „JPEG, PNG oder WebP · große Fotos werden verkleinert · noch 2 Plätze“.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Offer camera and gallery and shrink large photos`

---

### Task 12: Browsertests, Dokumentation und Abnahme

**Files:**
- Create: `frontend/e2e/issue-links.spec.ts`, `docs/photo-upload-acceptance.md`
- Modify in `frontend/e2e/`: `collection-a11y.spec.ts`, `collection.spec.ts`, `collection-paging.spec.ts`, `photos.spec.ts`, `pwa-update.spec.ts`, `pwa-offline.spec.ts`, `reading.spec.ts`, `trades.spec.ts`
- Modify in `docs/`: `trading.md`, `uxdesign.md`, `architecture.md`, `requirements.md`, `components.json`, `screens.json`, `privacy-data-inventory.md`; `frontend/src/routes/privacy/+page.svelte`, `CONTRIBUTING.md`

- [ ] **Step 1: Vorhandene Browsertests anpassen**

- `detail-sheet-backdrop` durch einen Klick neben das Fenster ersetzen, `page.once('dialog')` durch `confirm-button`, nach `delete-button` die Rückfrage bestätigen.
- `trades.spec.ts`: Beide Bestätigungen laufen über die Rückfrage. Scheitert das Aufräumen mit `trade_receipt_confirmed`, beendet es den Tausch über `/api/v1/admin/trades/{id}/cancel`; das Testkonto ist Admin.

- [ ] **Step 2: Tests für das Detailfenster schreiben** (`collection-a11y.spec.ts`, bei 1280 × 900 und 375 × 812)

- `/collection/add`: Zelle mit Enter öffnen, 30-mal Tab. Der Fokus bleibt im Fenster. Escape bringt ihn auf die Zelle zurück.
- Status und Zustand mit Pfeiltasten ändern und speichern.
- Das Mausrad über dem Hintergrund ändert `scrollY` nicht, und die Breite der Seite bleibt gleich.
- Zurück schließt das Fenster, die Adresse bleibt. Mit getippter Notiz fragt es, „Weiter bearbeiten“ behält die Notiz. Fünfmal Escape verliert sie ebenfalls nicht.
- axe prüft Detailfenster, Rückfrage und Fotoansicht in beiden Themes.
- `collection-paging.spec.ts`: Eintrag 150 öffnen und mit Zurück schließen. `scrollY` weicht höchstens 2 px ab.

- [ ] **Step 3: Tests für Doppelklick, Fotos und Links schreiben**

- `collection.spec.ts`: Doppelklick auf „Hinzufügen“ ergibt genau ein Exemplar und öffnet kein anderes Heft. `pwa-offline.spec.ts`: dasselbe ohne Verbindung und nach dem Übertragen.
- `photos.spec.ts`: Ein im Browser erzeugtes JPEG mit 5000 × 4000 Pixeln und mehr als 5 MiB lässt sich hochladen.
- `issue-links.spec.ts`, als Besucher und als Mitglied: Von `/` nur über Links zu „Entdecken“, „Serien“, einer Serie, einem Heft und dem nächsten Heft; dort sind Bewertung und Kommentare sichtbar. Als Mitglied dazu: Detailfenster, „Bewertungen und Kommentare“, Zurück führt zu `/collection`.
- `trades.spec.ts`: Nach der ersten Bestätigung fehlt „Tausch abbrechen“ auf beiden Seiten. Der Tausch steht unter `/admin/trades`.

- [ ] **Step 4: Dokumentation anpassen**

- `trading.md`: Abbruch nur bis zur ersten Bestätigung, danach nur durch Admins oder eine Kontolöschung; neuer Grund und beide Codes. Der Satz „Ein Abbruch bleibt bis zu diesem Zeitpunkt möglich“ entfällt.
- `requirements.md`: TA-005 um die Sperre ergänzen, FO-002 „Upload per Kamera oder aus vorhandenen Fotos“.
- `uxdesign.md`: 5.3 und 5.6, 6.1, 6.3, 9 (Rückfragen, Fokus nach dem Schließen, Zurück-Taste). `components.json`: `ConfirmDialog`, `ExploreNavigation`, `IssueDetailSheet`, `ConditionChips`. `screens.json`: die geänderten Seiten und `/admin/trades`.
- `architecture.md`: Tabellen der Routen, Absatz zum Tauschabschluss, Verkleinern im Browser.
- Datenschutz: Admins sehen bei Tauschen mit nur einer Bestätigung die Namen der Beteiligten, die Zahl der Hefte und die Zeitpunkte, nicht die Nachrichten. Auf der Datenschutzseite und in `privacy-data-inventory.md`.
- `CONTRIBUTING.md`: die neuen Tests aus Aufgabe 6 unter „Trade completion“.
- `photo-upload-acceptance.md`: Tabelle mit Gerät, System, Browser, Datum und Ergebnis für neues Foto, vorhandenes Foto, mehrere Fotos, Avatar und ein Foto in voller Auflösung, je einmal Android und iOS. Die Ergebnisse trägt Holger nach dem Test ein.

- [ ] **Step 5: E2E-Stack auf freien Ports starten und Browser nacheinander testen**

Auf Holgers Rechner belegt Herd Port 80. Eine Override-Datei in `.tmp/` legt Caddy und Mailpit auf freie Ports (`ports: !override`) und setzt `APP_BASE_URL`. Dazu `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL` und `MAILPIT_API_URL` setzen.

Run, einzeln: `npx playwright test --project=chromium`, `--project=firefox`, `--project=webkit`, `npm run test:e2e:mobile`, `npm run test:lighthouse`
Expected: PASS

- [ ] **Step 6: Übrige Prüfungen ausführen**

Run: `cargo fmt --check --all`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo test --locked --workspace`, `python scripts/openapi.py --check`, `python -m unittest discover -s scripts/tests -p "test_*.py"`; in `frontend/`: `npm run format:check`, `npm run lint`, `npm run check`, `npm run test:coverage`, `npm run build`
Expected: PASS

- [ ] **Step 7: Von Hand prüfen**

In Chrome bei 375 × 812 und 1280 × 900, hell und dunkel: Detailfenster mit langem Inhalt und Schließen-Knopf, Rückfrage über dem Fenster, Fotoansicht über dem Fenster, Heftseite am Anfang und Ende einer Serie, `/admin/trades` mit und ohne Einträge.

- [ ] **Step 8: Commit** `Chore: Cover issue details, trades and photos in browser tests and documentation`

## Abschluss

PR-Titel: `Feature: Make issues safe to edit and easy to find`. Der Text nennt `Closes #189`, `Closes #193`, `Closes #194` und `Closes #195`, dazu: keine Migration, keine Konfiguration, zwei neue Admin-Routen, ein Tausch lässt sich nach der ersten Bestätigung nicht mehr selbst abbrechen.

Issue 204 steht dort nur als `Refs #204`. Es verlangt eine Prüfung auf echten Geräten und bleibt offen, bis Holger sie auf je einem Android- und iOS-Gerät gemacht und in `photo-upload-acceptance.md` eingetragen hat.

Pushen und den PR öffnen erst nach Freigabe durch Holger, weil ein Merge nach Produktion deployt.
