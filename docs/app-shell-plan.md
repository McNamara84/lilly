# Umsetzungsplan: „Der Rahmen der App“

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Ziel:** Alles, was LILLY auf jeder Seite umgibt, funktioniert zuverlässig: Kopfzeile, Farbschema, Sync-Status und Seitenbreite. Die Sammlung öffnet sich auch ohne Netz direkt.

**Architektur:** Ein kleines Skript in `app.html` setzt das Farbschema vor dem ersten Bild, ein Modul verwaltet die Auswahl. Der Service Worker speichert bei der Installation das HTML jeder Offline-Seite und liefert offline nur noch dieses. Der Sync-Status wird eine Zeile unter der Kopfzeile, die nur bei Bedarf erscheint. Die Serienseite hält ihre Seite in der Adresse, das Backend nennt die Seite zu einer Heftnummer.

**Technik:** Svelte 5 (Runes), SvelteKit 3.7, Tailwind 4, Service Worker, Vitest, Playwright, Rust/Axum, SQLx

**Vorgabe:** die fünf Issues und der Abschnitt [Entscheidungen](#entscheidungen)

| Issue | Inhalt | Aufgabe |
|---|---|---|
| [#196](https://github.com/McNamara84/lilly/issues/196) `UX-007` | Farbschema merken, kein helles Aufblitzen | 1, 9 |
| [#191](https://github.com/McNamara84/lilly/issues/191) `PWA-002` | Sammlung offline direkt öffnen | 2 |
| [#206](https://github.com/McNamara84/lilly/issues/206) `UX-012` | Sync-Status verdeckt nichts mehr | 3, 4 |
| [#217](https://github.com/McNamara84/lilly/issues/217) `UX-015` | Sprunglink und aktueller Bereich | 5 |
| [#201](https://github.com/McNamara84/lilly/issues/201) `SV-018` | Seitennavigation der Serie, keine zu breiten Seiten | 6, 7, 8 |

## Entscheidungen

Mit Holger am 30.12.2026 abgestimmt:

1. **Umfang:** Alle fünf Issues kommen in einen PR.
2. **Sync-Status:** Ist alles synchron, erscheint nichts. Offline, wartende Änderungen, Fehler und Konflikte zeigt eine schmale Zeile unter der Kopfzeile, die beim Scrollen stehen bleibt. Der Inhalt rückt nach unten. Der letzte Abgleich und „Jetzt synchronisieren“ stehen im Profil.
3. **Farbschema:** Der Knopf in der Kopfzeile öffnet ein kleines Menü mit „System“, „Hell“ und „Dunkel“.
4. **Heftnummer:** Die Eingabe öffnet die Seite der Liste mit diesem Heft, scrollt dorthin und hebt es kurz hervor.
5. **„LILLY installieren“:** Der Knopf steht in der Fußzeile und im Profil. Der Hinweis auf eine neue App-Version kommt in die neue Zeile.
6. **Datenschutzerklärung:** Sie nennt künftig Farbschema und Offline-Daten. Die Version bleibt `2027-01-01`.

Beim Planen festgelegt, bitte beim Lesen prüfen:

7. **Kein Flackern beim Speichern:** Online erscheinen wartende Änderungen erst nach 2 Sekunden. Beim normalen Speichern sieht man die Zeile also nicht. Offline, Fehler und Konflikte erscheinen sofort.
8. **Abschluss:** War die Zeile sichtbar, steht dort nach dem Abgleich 3 Sekunden „Alles synchronisiert“. Dann verschwindet sie.
9. **„Jetzt synchronisieren“ lädt auch neu:** Der heutige Knopf überträgt nur wartende Änderungen. Gibt es keine, passiert nichts, und der letzte Abgleich bleibt alt. Der Knopf im Profil lädt danach auch Katalog und Sammlung neu.
10. **Offline gilt die Version der Installation:** Der Service Worker merkt sich nicht mehr jede besuchte Adresse. Bisher landet nach einem Deployment HTML der neuen Version im Speicher der alten und kann offline auf fehlende Dateien verweisen.
11. **`/login` offline:** Besucher sehen das Anmeldeformular mit dem Offline-Hinweis. Angemeldete gelangen wie online zur Startseite, die Adresse ist dann `/`.
12. **Aktueller Bereich:** Er ist ab 768 px in der Linkfarbe unterstrichen, für Besucher auch auf dem Handy. Zu „Entdecken“ gehören `/series`, `/issues` und `/users`, zu „Profil“ gehört `/account`. Auf der Startseite ist „LILLY“ unterstrichen, weil es dort keinen eigenen Link gibt.
13. **Fokus nach einem Seitenwechsel:** SvelteKit setzt ihn an den Anfang und meldet Screenreadern den Titel. Das bleibt so und wird getestet. Der erste Tab-Schritt führt damit immer zum Sprunglink.
14. **Heftnummern:** Das Feld erscheint nur bei mehr als einer Seite. Doppelbände sind unter beiden Nummern zu finden.
15. **Seitenbreite:** Beim Nachmessen war bei 320 px auch `/privacy` zu breit (344 px). Das steht nicht im Issue und kommt mit in den PR.

**Nicht enthalten:**

- `offline.html` und `error.html` folgen weiter dem System, nicht der eigenen Auswahl.
- Weitere Seiten direkt offline öffnen, etwa `/profile`, `/series` und `/issues`. Sie zeigen weiter „Offline nicht verfügbar“.
- Die Rohwerte `owned` und `duplicate` im Konfliktfenster
- Sprung zu einer Heftnummer in `/collection/add` ([#209](https://github.com/McNamara84/lilly/issues/209)), Seiten bei Tausch und Nachrichten ([#190](https://github.com/McNamara84/lilly/issues/190)), unterschiedliche Heftzahlen ([#205](https://github.com/McNamara84/lilly/issues/205)), Obergrenze für gespeicherte Cover ([#214](https://github.com/McNamara84/lilly/issues/214)), neue Import-Adapter

## Global Constraints

- Branch `fix/app-shell` in einem eigenen Worktree, abgezweigt von `origin/main` bei `4ed3d53`. Das Hauptverzeichnis steht noch auf dem gemergten Branch `fix/dashboard-stats-refresh`.
- Code, Kommentare und Commits auf Englisch; Oberfläche und Pläne auf Deutsch, Anrede „du“. Nur die Datenschutzerklärung siezt.
- Commit-Titel beginnen mit `Feature:`, `Fix:`, `Refactor:` oder `Chore:`.
- Svelte 5 Runes und TypeScript, keine Stores und kein `$:`. API-Aufrufe nur über `src/lib/api/`.
- WCAG 2.1 AA in beiden Themes: Text 4,5:1, Bedienelemente 3:1.
- `script-src 'self'` bleibt. Kein `unsafe-inline`.
- Neuer und geänderter Code erreicht mindestens 80 % Testabdeckung.
- Keine Migration, keine neue Abhängigkeit, keine neue Einstellung.
- Bestehende Testids bleiben, sofern unten nichts anderes steht.
- Nach der API-Änderung `python scripts/openapi.py` ausführen und `docs/openapi.json` mit committen.
- Ein Merge nach `main` deployt nach Produktion.

**Tests vorbereiten:** Frontend-Befehle laufen in `frontend/`. Backend-Tests brauchen den Container und die drei Variablen aus [CONTRIBUTING.md](../CONTRIBUTING.md#development-environment). Ohne `DATABASE_URL` überspringen sie sich selbst und sind trotzdem grün. Die vorhandenen Browsertests passt erst Aufgabe 10 an.

## Review Focus

1. **Nach einem Deployment ist die alte App noch offen, dann bricht das Netz ab:** Die Sammlung öffnet sich trotzdem vollständig. → Aufgabe 2
2. **Der Abgleich scheitert alle 5 Sekunden erneut:** Die Fehlerzeile bleibt ruhig stehen, und Screenreader lesen sie nicht jedes Mal vor. → Aufgabe 3
3. **Update-Hinweis und Konflikt gleichzeitig bei 320 px:** Die Zeile wird höher, die Filterleiste der Sammlung rückt mit und bleibt bedienbar. → Aufgaben 3 und 10
4. **Der Browser verbietet das Speichern:** Das Farbschema wechselt trotzdem für die offene Seite, nichts stürzt ab. → Aufgabe 1
5. **`?page=999`, `?page=0` und `?page=abc`:** Es erscheint die letzte beziehungsweise die erste Seite, nie eine leere Liste. → Aufgabe 7

## Dateien

| Datei | Aufgabe der Datei |
|---|---|
| `frontend/src/app.html` | Farbschema vor dem ersten Bild setzen |
| `frontend/src/lib/theme.svelte.ts` (neu) | Auswahl, Speichern, System und andere Tabs beobachten |
| `frontend/src/lib/components/navigation/ThemeMenu.svelte` (neu) | Knopf und Menü |
| `frontend/src/lib/offline/cache-policy.ts`, `src/service-worker/index.ts` | Offline-Seiten vorab speichern und ausliefern |
| `frontend/src/lib/offline/status.svelte.ts` | Zustand, Text, manueller Abgleich |
| `frontend/src/lib/components/offline/OfflineStatus.svelte` | Zeile unter der Kopfzeile, Konflikte, App-Update |
| `frontend/src/lib/components/offline/DeviceSettings.svelte` (neu) | Abschnitt „Auf diesem Gerät“ im Profil |
| `frontend/src/lib/components/navigation/NavigationLink.svelte` | Bereich hervorheben |
| `frontend/src/routes/+layout.svelte`, `src/app.css` | Teile verbinden, Abstände |
| `backend/src/db/issues.rs`, `backend/src/routes/series.rs` | Seite zu einer Heftnummer |
| `frontend/src/lib/api/series.ts`, `src/routes/series/[slug]/+page.svelte` | Seite in der Adresse, Sprung zum Heft |

Die Aufgaben 1 bis 5 ändern `+layout.svelte` und laufen deshalb nacheinander. Aufgabe 6 ist davon unabhängig, Aufgabe 7 braucht Aufgabe 6.

---

### Task 1: Farbschema merken

**Files:**
- Create: `frontend/src/lib/theme.svelte.ts`, `frontend/src/lib/components/navigation/ThemeMenu.svelte`
- Modify: `frontend/src/app.html`, `frontend/src/routes/+layout.svelte` (Zustand `theme`, erster `$effect`, `toggleTheme`, Knopf)
- Test: `frontend/tests/theme.test.ts` (neu), `frontend/tests/theme-menu.test.ts` (neu), `frontend/tests/layout.test.ts`

**Interfaces:**
- Produces in `#lib/theme.svelte.js`:

```ts
export type ThemeChoice = 'system' | 'light' | 'dark';
/** Also read by the script in `src/app.html`. */
export const THEME_KEY = 'lilly-theme';
export function getTheme(): { readonly choice: ThemeChoice; readonly active: 'light' | 'dark' };
export function chooseTheme(choice: ThemeChoice): void;
/** Follows the system and other tabs. Returns the function that stops it. */
export function initializeTheme(): () => void;
```

- `ThemeMenu.svelte` ohne Props, mit den Testids `theme-button` und `theme-menu`

- [ ] **Step 1: Tests für Skript und Modul schreiben**

`theme.test.ts` liest `src/app.html`, schneidet den Inhalt von `<script nonce="%sveltekit.nonce%">` heraus und führt ihn mit `new Function(code)()` aus. `matchMedia` ist ein Mock, dessen `change`-Listener der Test auslösen kann.

```ts
it.each([
	[null, 'dark', 'dark'], [null, 'light', 'light'],
	['light', 'dark', 'light'], ['dark', 'light', 'dark'],
	['purple', 'dark', 'dark']
] as const)('shows stored "%s" on a %s system as %s from the start', (stored, system, expected) => {
	prepare(stored, system);
	runInlineScript();
	expect(root.dataset.theme).toBe(expected);
	// The module must agree with the script, otherwise the page flashes after hydration.
	stop = initializeTheme();
	expect(getTheme().active).toBe(expected);
	expect(root.dataset.theme).toBe(expected);
});
```

Dazu je ein Test:

- `chooseTheme('dark')` speichert `dark` unter `lilly-theme`. `chooseTheme('system')` entfernt den Eintrag und zeigt wieder das Schema des Systems.
- Bei „System“ ändert ein `change`-Ereignis `data-theme` sofort, bei „Hell“ nicht.
- Ein `storage`-Ereignis mit `key: 'lilly-theme'` übernimmt die Auswahl eines anderen Tabs, ebenso eines mit `key: null` (Websitedaten gelöscht).
- Wirft `localStorage` bei jedem Zugriff, läuft das Skript durch, und `chooseTheme('dark')` setzt trotzdem `data-theme="dark"`.
- Nach dem Aufruf der zurückgegebenen Funktion wirken beide Ereignisse nicht mehr.

- [ ] **Step 2: Tests für das Menü schreiben** (`theme-menu.test.ts`)

- Der Knopf heißt „Farbschema, aktuell System“ und hat `aria-expanded="false"`.
- Nach dem Klick zeigt `theme-menu` (`role="dialog"`, Name „Farbschema“) drei Radioknöpfe „System“, „Hell“ und „Dunkel“. Der gewählte ist markiert und hat den Fokus.
- „Dunkel“ wirkt sofort, das Menü bleibt offen, und der Knopf heißt „Farbschema, aktuell Dunkel“.
- `Escape` schließt das Menü und setzt den Fokus auf den Knopf. Ein Klick daneben und ein Tab-Schritt hinaus schließen es ebenfalls.

In `layout.test.ts` entfallen `renders the theme toggle button` und `switches from the $system system theme to $other and back`. Dafür kommt der Test dazu, dass Besucher und Mitglieder genau einen Knopf `/^Farbschema/` in der Kopfzeile haben.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/theme.test.ts tests/theme-menu.test.ts tests/layout.test.ts`
Expected: FAIL, Skript, Modul und Menü fehlen

- [ ] **Step 4: Skript in `app.html` einfügen**, direkt vor `%sveltekit.head%`

```html
<!-- Before the first paint, so that the page never flashes in the other theme. See theme.svelte.ts. -->
<script nonce="%sveltekit.nonce%">
	(function () {
		var stored = null;
		try {
			stored = localStorage.getItem('lilly-theme');
		} catch (error) {
			// Without storage the system decides.
		}
		var dark =
			stored === 'dark' ||
			(stored !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
		document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
	})();
</script>
```

SvelteKit setzt die Nonce je Antwort ein. Gespeichertes HTML enthält Nonce und Header derselben Antwort, das Skript läuft also auch offline.

- [ ] **Step 5: Modul und Menü umsetzen**

- Das Menü nutzt native Radioknöpfe in einem `fieldset`. Pfeiltasten funktionieren damit ohne eigenen Code.
- Position und Aussehen wie `notification-popover` in `NotificationBell.svelte`, Breite `w-44`.
- Symbole auf dem Knopf: Sonne und Mond von heute, dazu ein Monitor für „System“. Der Knopf bleibt 36 × 36 px groß. Für Admins sind bei 320 px nur noch 18 px frei.
- `+layout.svelte` ruft `initializeTheme()` in einem `$effect` auf und gibt dessen Ergebnis zurück.

- [ ] **Step 6: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 7: Commit** `Fix: Remember the colour theme and show it from the first frame`

---

### Task 2: Offline-Seiten direkt öffnen

**Files:**
- Modify: `frontend/src/lib/offline/cache-policy.ts`, `frontend/src/service-worker/index.ts`
- Test: `frontend/tests/pwa.test.ts`, `frontend/tests/service-worker.test.ts`

**Interfaces:**
- Produces in `cache-policy.ts`, ersetzt `isCacheableNavigationPath`:

```ts
/** Pages that open directly without a connection. */
export const OFFLINE_PAGES = ['/', '/login', '/collection', '/collection/add'] as const;
/** The offline page that belongs to an address, or null if the address needs a connection. */
export function offlinePage(pathname: string): (typeof OFFLINE_PAGES)[number] | null;
```

- [ ] **Step 1: Tests schreiben**

`pwa.test.ts`: `offlinePage` liefert für `/collection/` und `/collection` jeweils `/collection`, für `/` die Startseite und für `/collection/import`, `/messages`, `/users/2/collection` und `/loginx` `null`.

`service-worker.test.ts`: `precaches public assets and tolerates an unavailable app shell` und `uses network-first navigation with cached page and shell fallbacks` ersetzen durch:

- Die Installation lädt alle vier Seiten mit `cache: 'reload'` und legt sie unter ihrem Pfad ab.
- Antwortet eine der vier Seiten mit 503, nach einer Umleitung (`redirected`) oder gar nicht, scheitert die Installation. Der Browser behält dann den alten Service Worker und versucht es später erneut.
- Offline liefert `/collection?status=wanted` das HTML von `/collection`, `/collection/add/` das von `/collection/add` und `/login` das von `/login`. Die Antwort ist nie das HTML von `/`.
- Eine Navigation online ruft `cache.put` nicht auf (Review Focus 1).
- Fehlt die gespeicherte Seite, kommt `/offline.html`; fehlt auch sie, scheitert die Anfrage.
- `PURGE_PRIVATE_DATA` löscht alle LILLY-Caches und füllt den App-Cache danach neu. Scheitert das Füllen, endet das Ereignis trotzdem ohne Fehler.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/pwa.test.ts tests/service-worker.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

- `async function precache(): Promise<void>` lädt Dateien und Seiten. `install` und `PURGE_PRIVATE_DATA` nutzen sie. Das HTML ist für alle gleich, weil der Server die Seiten ohne Benutzerdaten ausliefert.
- `networkFirstNavigation(request, page)` reicht die Netzantwort unverändert durch. Nur bei einem Netzwerkfehler antwortet sie aus dem Cache.
- Der Kommentar über `offlinePageNavigation` behauptet, die Dateien der übrigen Seiten seien nicht gespeichert. Das stimmt nicht mehr: Der Grund ist, dass diese Seiten ihre Daten vom Server brauchen.

- [ ] **Step 4: Tests erneut ausführen**, Expected: PASS. Dazu `npm run check:service-worker`.

- [ ] **Step 5: Commit** `Fix: Open every offline page directly without a connection`

---

### Task 3: Sync-Status als Zeile unter der Kopfzeile

**Files:**
- Modify: `frontend/src/lib/offline/status.svelte.ts`, `frontend/src/lib/components/offline/OfflineStatus.svelte`, `frontend/src/routes/+layout.svelte`, `frontend/src/app.css`, `frontend/src/lib/components/collection/CollectionFilterBar.svelte:189`, `frontend/src/routes/collection/+page.svelte:281`
- Test: `frontend/tests/offline-status.test.ts`, `offline-status-lifecycle.test.ts`, `offline-status-component.test.ts`, `layout.test.ts`

**Interfaces:**
- Produces in `status.svelte.ts`, ersetzt `formatOfflineStatusLabel`:

```ts
export type SyncState = 'offline' | 'conflict' | 'error' | 'pending' | 'synchronized';
export function syncState(status: SyncStatusInput): SyncState;
export function syncStateLabel(status: SyncStatusInput): string;
```

`SyncStatusInput` ist das bisherige `OfflineStatusLabelInput` ohne `syncing`.

- `OfflineStatus.svelte` bekommt die Prop `member: boolean`.
- Testids: `sync-status` ist der immer vorhandene Rahmen mit `data-state={SyncState}`. `offline-status` ist die sichtbare Zeile, `offline-status-action` ihr Knopf. `pwa-update-notice` und `conflict-panel` bleiben.
- CSS-Variable `--status-height` auf `:root`, Vorgabe `0px`

- [ ] **Step 1: Tests für Zustand und Text schreiben** (`offline-status.test.ts`, ersetzt beide Tests zu `formatOfflineStatusLabel`)

Der erste zutreffende Zustand gilt:

| Bedingung | Zustand | Text |
|---|---|---|
| `online: false` | `offline` | „Offline“ |
| `online: false`, 1 oder 3 Änderungen | `offline` | „Offline · 1 Änderung wartet“, „Offline · 3 Änderungen warten“ |
| `online: false`, 3 Änderungen, 1 Konflikt | `offline` | „Offline · 1 Konflikt“ |
| 2 Konflikte | `conflict` | „2 Konflikte“ |
| Fehler, 3 Änderungen | `error` | „Synchronisierung fehlgeschlagen · 3 Änderungen warten“ |
| Fehler ohne Änderungen | `error` | „Synchronisierung fehlgeschlagen“ |
| 1 Änderung | `pending` | „1 Änderung wartet“ |
| sonst | `synchronized` | „Alles synchronisiert“ |

`offline-status-lifecycle.test.ts`: `syncError` bleibt während eines neuen Versuchs stehen und verschwindet erst nach einem Erfolg (Review Focus 2). Heute wird er zu Beginn jedes Versuchs geleert.

- [ ] **Step 2: Tests für die Zeile schreiben** (`offline-status-component.test.ts`, mit `vi.useFakeTimers()`)

- Synchron: `sync-status` hat `data-state="synchronized"`, `offline-status` fehlt.
- `member: false`: Weder offline noch bei Konflikten erscheint `offline-status`. `pwa-update-notice` erscheint trotzdem.
- `pending` erscheint nach 2.000 ms, nicht nach 1.900 ms. Endet der Zustand vorher, erscheint nichts. `offline`, `error` und `conflict` erscheinen sofort.
- Wird aus einer sichtbaren Zeile `synchronized`, steht dort 3.000 ms „Alles synchronisiert“ ohne Knopf, danach nichts.
- Knöpfe: bei `conflict` und bei `offline` mit Konflikten „Konflikte ansehen“ mit `aria-expanded`, bei `error` „Erneut versuchen“, bei `pending` „Jetzt synchronisieren“, bei `offline` ohne Konflikte keiner. Läuft ein Abgleich, ist der Knopf gesperrt und heißt „Wird synchronisiert …“. Der Text der Zeile ändert sich dabei nicht.
- Update-Hinweis und Konflikt erscheinen gleichzeitig in zwei Reihen. `--status-height` entspricht der gemessenen Höhe des Rahmens und ist nach dem Entfernen der Komponente nicht mehr gesetzt (Review Focus 3).
- Der Text steht in einem Element mit `aria-live="polite"`, das schon vor der ersten Meldung vorhanden ist. Der Knopf liegt außerhalb davon.
- Die vorhandenen Tests zu Konflikten, Update-Fehler und fehlendem Profil laufen über `offline-status-action` weiter. Der Teil mit `pwa-install-button` wandert in Aufgabe 4.

In `layout.test.ts`: Der Status steht im Dokument nach der Kopfzeile und vor `main`. Er bekommt `member` aus `auth.isAuthenticated`.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/offline-status.test.ts tests/offline-status-lifecycle.test.ts tests/offline-status-component.test.ts tests/layout.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Der Rahmen steht im Seitenfluss direkt nach der Kopfzeile, mit `sticky top-14 z-46`. Das `pt-14` wandert von `main` auf den äußeren `div`.
- Der Hintergrund ist fast deckend wie bei `.bottom-nav` (`--surface-raised` zu 92 %), mit einer Linie unten. Fehler und Konflikte haben zusätzlich ein Warnsymbol, damit nicht nur die Farbe sie unterscheidet.
- `bind:offsetHeight` am Rahmen schreibt `--status-height` auf `document.documentElement` und entfernt sie beim Zerstören. In `app.css` wird `scroll-padding-top` zu `calc(4rem + var(--status-height))`.
- `CollectionFilterBar` klebt bei `top-[calc(3.5rem+var(--status-height))]`, der Listenanfang in `/collection` nutzt denselben Wert für `scroll-margin-top`. Die Meldung `auth.logoutError` rückt ebenso nach unten.
- `conflict-panel` liegt absolut unter der Zeile und zählt nicht zur Höhe.
- Der Update-Hinweis ist eine eigene Reihe im selben Rahmen.

- [ ] **Step 5: Tests erneut ausführen**, Expected: PASS. Dazu `npx vitest run tests/collection-page.test.ts tests/collection-components.test.ts`.

- [ ] **Step 6: Commit** `Fix: Show the sync status only when it matters and beside the content`

---

### Task 4: „Auf diesem Gerät“ und Installation

**Files:**
- Create: `frontend/src/lib/components/offline/DeviceSettings.svelte`
- Modify: `frontend/src/lib/offline/status.svelte.ts`, `frontend/src/lib/api/collection.ts` (`refreshOfflineSnapshot`), `frontend/src/routes/profile/+page.svelte`, `frontend/src/routes/+layout.svelte` (Fußzeile)
- Test: `frontend/tests/device-settings.test.ts` (neu), `offline-status-lifecycle.test.ts`, `collection-api-offline.test.ts`, `profile-page.test.ts`, `layout.test.ts`

**Interfaces:**
- Consumes: `ActionMessage.svelte` und `ActionResult`, `getPwaState()`, `promptInstall()`
- Produces in `status.svelte.ts`:

```ts
/** Sends waiting changes, then loads the catalogue and the collection again. Throws if either fails. */
export async function synchronizeDevice(): Promise<void>;
```

- Testids: `device-settings`, `last-synced`, `synchronize-button`, `synchronize-message`, `profile-install-button`; in der Fußzeile bleibt `pwa-install-button`.

- [ ] **Step 1: Tests schreiben**

- `synchronizeDevice` ruft zuerst `syncPendingCollectionChanges`, dann `refreshOfflineSnapshot` auf. Scheitert der erste Schritt, folgt der zweite nicht, und der Fehler kommt an. Offline scheitert der Aufruf sofort.
- `refreshOfflineSnapshot` löst nach dem Speichern `lilly:offline-change` aus, nach einem Kontowechsel nicht. Bisher fehlt der Zeitpunkt nach dem ersten Besuch bis zum nächsten Laden.
- `device-settings.test.ts`:
  - `last-synced` zeigt „Letzter Abgleich: 30.12.2026, 14:05“ in Ortszeit mit `<time datetime>`, ohne Wert „Noch nicht abgeglichen“.
  - Erfolg meldet `synchronize-message` „Deine Sammlung ist auf dem neuesten Stand.“. Mit offenen Konflikten steht dort nichts, weil die Zeile oben sie nennt. Ein Fehler zeigt den deutschen Text aus `errorMessage(cause, 'Die Sammlung konnte nicht synchronisiert werden.')`.
  - Offline ist der Knopf gesperrt, daneben steht „Dafür brauchst du eine Internetverbindung.“ Während des Abgleichs heißt er „Wird synchronisiert …“.
  - `profile-install-button` „LILLY installieren“ erscheint nur, wenn `canInstall` gilt.
- `profile-page.test.ts`: Der Abschnitt steht zwischen „Sichtbarkeit“ und „Konto löschen“. Er erscheint auch, wenn das Profil nicht geladen werden kann, also offline.
- `layout.test.ts`: Die Fußzeile zeigt den Knopf für Besucher und Mitglieder nur bei `canInstall`. Ein Klick ruft `promptInstall` auf.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/device-settings.test.ts tests/offline-status-lifecycle.test.ts tests/collection-api-offline.test.ts tests/profile-page.test.ts tests/layout.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

Der Abschnitt hat die Überschrift „Auf diesem Gerät“ und den Text „LILLY speichert deine Sammlung auf diesem Gerät, damit du sie auch ohne Internetverbindung nutzen kannst.“ Aussehen wie „Sichtbarkeit“. Ein Snippet in `profile/+page.svelte` zeigt ihn an beiden Stellen.

- [ ] **Step 4: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Feature: Synchronise and install LILLY from the profile`

---

### Task 5: Sprunglink und aktueller Bereich

**Files:**
- Modify: `frontend/src/routes/+layout.svelte`, `frontend/src/lib/components/navigation/NavigationLink.svelte`, `frontend/src/routes/account/deletion/+page.svelte:50`, `frontend/src/routes/reset-password/+page.svelte:96`
- Test: `frontend/tests/layout.test.ts`, `account-deletion-page.test.ts`, `reset-password-page.test.ts`

**Interfaces:**
- Produces: Prop `areas?: readonly string[]` an `NavigationLink`, Pfade ohne führenden Schrägstrich, die ebenfalls zum Bereich gehören; Testids `skip-link` und `home-link`; `<main id="main" tabindex="-1">`

- [ ] **Step 1: Tests schreiben**

- `skip-link` ist das erste fokussierbare Element, auch wenn `auth.logoutError` gesetzt ist. Er heißt „Zum Inhalt springen“ und zeigt auf `#main`. Ein Klick setzt den Fokus auf `main` und ändert die Adresse nicht, damit „Zurück“ weiter zur vorigen Seite führt.
- `marks the area of $path as current` erweitern:

```ts
{ path: '/', current: { 'home-link': 'page', 'dashboard-link': 'page' } },
{ path: '/series/maddrax', current: { 'explore-link': 'true' } },
{ path: '/issues/7', current: { 'explore-link': 'true' } },
{ path: '/users/2/collection', current: { 'explore-link': 'true' } },
{ path: '/account/security', current: { 'profile-link': 'true' } },
{ path: '/series-of-others', current: {} }
```

- `/account/deletion` und `/reset-password` enthalten kein eigenes `main`. Auf der zweiten Seite steht heute derselbe Fehler, obwohl Issue 217 nur die erste nennt.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/layout.test.ts tests/account-deletion-page.test.ts tests/reset-password-page.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

- Der Sprunglink ist unsichtbar (`sr-only`), bis er den Fokus hat. Dann liegt er links oben über der Kopfzeile, mit `--surface-raised` und dem üblichen Fokusrahmen. `main` selbst bekommt keinen Rahmen.
- Hervorhebung ab `md`: `--text-primary`, 2 px unterstrichen in `--link`. Nicht fett, damit sich nichts verschiebt: Bei 768 px sind für Admins nur 17 px frei. Links ohne Symbol haben die Unterstreichung in jeder Breite. Die Hervorhebung unterhalb von `md` bleibt.
- In beiden Seiten wird aus `<main>` ein `<div>`.

- [ ] **Step 4: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Feature: Skip to the content and highlight the current area`

---

### Task 6: Seite zu einer Heftnummer (Backend)

**Files:**
- Modify: `backend/src/db/issues.rs`, `backend/src/routes/series.rs` (`PaginationParams`, `list_series_issues`), `docs/openapi.json`, `docs/api.md`
- Test: `series_name_their_editions_and_list_the_issues_of_each` in `backend/src/routes/series.rs`

**Interfaces:**
- Produces: `GET /api/v1/series/{slug}/issues?issue_number=N` liefert die Seite mit diesem Heft; `page` in der Antwort nennt sie. `issue_number` geht vor `page`. Ohne Treffer 404 mit dem Code `not_found`.
- Produces in `db/issues.rs`:

```rust
/// Position of the issue with this number in its edition, starting at 1. A double issue has both
/// of its numbers.
pub async fn find_issue_position(
    pool: &MySqlPool,
    edition_id: u32,
    issue_number: u32,
) -> Result<Option<u32>, sqlx::Error>
```

- [ ] **Step 1: Test erweitern**

Auflage 2 enthält die Hefte 11, 12 und 13. Vor den Prüfungen erhält Heft 13 per `UPDATE` das Ende 14.

```rust
for (query, page, expected) in [
    ("?edition=2&per_page=2&issue_number=11", 1, vec![11, 12]),
    ("?edition=2&per_page=2&issue_number=13", 2, vec![13]),
    ("?edition=2&per_page=2&issue_number=14", 2, vec![13]),
    ("?edition=2&per_page=2&issue_number=12&page=2", 1, vec![11, 12]),
    ("?issue_number=4", 1, vec![1, 2, 3, 4]),
] { /* status 200, `page`, issue numbers, unchanged `total` */ }
for query in ["?edition=2&issue_number=10", "?edition=2&issue_number=15", "?issue_number=0"] {
    /* status 404, code "not_found" */
}
```

- [ ] **Step 2: Test ausführen**

Run: `cargo test --locked -p lilly-backend routes::series`
Expected: FAIL, der Parameter wird ignoriert

- [ ] **Step 3: Umsetzen**

Das Heft mit derselben Bedingung finden wie `collection.rs:47` (`? BETWEEN issue_number AND COALESCE(issue_number_end, issue_number)`), dann die Hefte der Auflage bis zu dessen `issue_number` zählen. Seite: `(position - 1) / per_page + 1`. Fehlertext: `Issue '{number}' of series '{slug}' not found`.

- [ ] **Step 4: Test und Vertrag prüfen**

Run: `cargo test --locked -p lilly-backend routes::series`, `python scripts/openapi.py`, `python scripts/openapi.py --check`
Expected: PASS. In `docs/openapi.json` kommt nur der Parameter dazu.

- [ ] **Step 5: `docs/api.md` ergänzen und committen** `Feature: Find the page of an issue number`

---

### Task 7: Serienseite mit Seite in der Adresse

**Files:**
- Modify: `frontend/src/lib/api/series.ts`, `frontend/src/routes/series/[slug]/+page.svelte`
- Test: `frontend/tests/series-api.test.ts`, `series-api-offline.test.ts`, `series-slug-page.test.ts`

**Interfaces:**
- Consumes: Aufgabe 6, `PageNavigation.svelte`
- Produces in `series.ts`:

```ts
/** Page of `fetchSeriesIssues` that contains this issue number, or null if there is none. */
export async function findIssuePage(
	slug: string,
	issue_number: number,
	edition?: string
): Promise<number | null>;
```

- Testids: `pagination` (bleibt), `issue-jump`, `issue-jump-input`, `issue-jump-error`, `issues-heading`

- [ ] **Step 1: Tests für die API schreiben**

- `findIssuePage('maddrax', 120, '2')` fragt `issue_number=120&edition=2` ab und liefert `page` aus der Antwort. 404 ergibt `null`, andere Fehler kommen an.
- Offline kommt die Seite aus dem gespeicherten Katalog, mit 50 Heften je Seite und beiden Nummern eines Doppelbands. Ohne Treffer `null`.

- [ ] **Step 2: Tests für die Seite schreiben**

- `?page=3` lädt Seite 3. `?page=0`, `?page=abc` und `?page=1.5` laden Seite 1. Bei 120 Heften führt `?page=999` mit `replace: true` zu `?page=3` (Review Focus 5).
- „Weiter“ führt zu `?page=2` und behält `edition`. Seite 1 steht ohne `page` in der Adresse. Ein Wechsel der Auflage beginnt auf Seite 1.
- Die Navigation zeigt „Seite 2 von 3“ und nur „Zurück“ und „Weiter“.
- Nach „Weiter“ hat `issues-heading` („Hefte, Seite 2 von 3“) den Fokus und steht oben. Nach „Zurück“ im Browser wird der Fokus nicht gesetzt, damit SvelteKit die alte Position wiederherstellt.
- Heft 120 eingeben und absenden führt zu `?page=3`. Danach hat die Karte von Heft 120 den Fokus und 3 Sekunden lang `data-highlighted`. Liegt das Heft auf der gezeigten Seite, geschieht das ohne neue Navigation.
- Heft 9999 meldet „Heft 9999 ist in dieser Liste nicht enthalten.“ in `issue-jump-error`, verknüpft über `aria-describedby`. Liste und Eingabe bleiben. Ein leeres Feld meldet „Bitte gib eine Heftnummer ein.“
- Ein Netzwerkfehler beim Sprung meldet den deutschen Text aus `errorMessage(cause, 'Das Heft konnte nicht gesucht werden.')`.
- Kommt die Antwort auf einen Sprung erst nach einem Wechsel der Auflage, ändert sie nichts mehr.
- Bei einer einzigen Seite fehlen Navigation und Feld.
- `keeps the series and the shown page when another page cannot be loaded` bleibt: Die bisherige Liste bleibt stehen, die Navigation nennt weiter deren Seite, und „Erneut versuchen“ lädt die Seite aus der Adresse. Zeigt „Weiter“ auf die Seite, die schon in der Adresse steht, lädt der Klick sie ebenfalls.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/series-api.test.ts tests/series-api-offline.test.ts tests/series-slug-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Laden aus der Adresse nach dem Muster von `explore/+page.svelte`, Navigation mit `goto(…, { reset: false })`.
- Nur „Weiter“, „Zurück“ und der Sprung merken sich, wohin der Fokus nach dem Laden soll. Beim ersten Laden und beim Browserverlauf bleibt er, wo er ist.
- Das Feld steht über dem Raster: Beschriftung „Heft Nr.“, `inputmode="numeric"`, `maxlength="6"`, Knopf „Zeigen“.
- Die Hervorhebung ist ein 3 px breiter Rahmen in `--link`, ohne Bewegung.

- [ ] **Step 5: Tests erneut ausführen**, Expected: PASS

- [ ] **Step 6: Commit** `Fix: Keep the pages of a series short and in the address`

---

### Task 8: Keine Seite breiter als der Bildschirm

**Files:**
- Create: `frontend/e2e/layout-width.spec.ts`
- Modify: `frontend/src/routes/collection/import/+page.svelte:300`, `frontend/src/routes/privacy/+page.svelte:19`

- [ ] **Step 1: Test schreiben**

Bei 320 und 375 px Breite für `/login`, `/register`, `/forgot-password`, `/reset-password`, `/privacy`, `/imprint`, `/series`, `/explore` und `/explore/statistics` ohne Anmeldung. Mit Anmeldung für `/`, `/collection`, `/collection/add?series=maddrax`, `/collection/import`, `/series/maddrax`, `/series/john-sinclair`, eine Heftseite, `/trades`, `/trades/offers`, `/trades/wanted`, `/trades/wanted/add`, `/messages`, `/profile`, `/account/security`, `/account/data-export` und die Adminseiten:

```ts
await page.goto(path);
await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
await page.waitForLoadState('networkidle');
const { scrollWidth, clientWidth } = await page.evaluate(() => {
	const { scrollWidth, clientWidth } = document.documentElement;
	return { scrollWidth, clientWidth };
});
expect(scrollWidth, path).toBe(clientWidth);
```

Schlägt die Prüfung fehl, nennt der Test zusätzlich die ersten drei zu breiten Elemente.

Die Testdaten enthalten je Serie nur rund 100 Hefte, also zwei Seiten. Damit der Test den Fehler aus Issue 201 erkennt, setzt er für `/series/john-sinclair` per `page.route` in der Antwort der Heftliste `total` auf 2529.

- [ ] **Step 2: Test gegen den Stack ausführen** (Start siehe Aufgabe 10)

Run: `npx playwright test e2e/layout-width.spec.ts --project=chromium`
Expected: FAIL bei `/collection/import` (385 px) und `/privacy` (344 px). `/series/…` ist nach Aufgabe 7 in Ordnung.

- [ ] **Step 3: Beheben**

- Dateifeld: `w-full`, das umgebende `div` `min-w-0`.
- Überschrift der Datenschutzerklärung: `text-2xl sm:text-3xl`. Der Text bleibt, sonst schlägt `test_privacy_policy.py` an.
- Findet der Test weitere Seiten, sie auf dieselbe Weise beheben und im PR nennen. Die Messung beim Planen lief mit leeren Testdaten und erfasste nicht jede Seite.

- [ ] **Step 4: Test erneut ausführen**, Expected: PASS

- [ ] **Step 5: Commit** `Fix: Keep every page inside narrow screens`

---

### Task 9: Datenschutzerklärung

**Files:**
- Modify: `frontend/src/routes/privacy/+page.svelte` (Abschnitt 9), `scripts/tests/test_privacy_policy.py` (`REVIEWED`), `docs/privacy-data-inventory.md`

- [ ] **Step 1: Text ändern**

Die Überschrift wird „9. Cookies und Speicher im Browser“. Der vorhandene Absatz bleibt. Danach folgen:

> Damit Sie Ihre Sammlung auch ohne Internetverbindung nutzen können, speichert LILLY nach der Anmeldung eine Kopie im Browser dieses Geräts: Kontodaten wie Anzeigename und E-Mail-Adresse, den Heftkatalog, Ihre Sammlung mit Notizen, Kennzahlen dazu und Änderungen, die noch nicht übertragen sind. Beim Abmelden wird diese Kopie gelöscht. Zurück bleiben Programmdateien, Cover und ein technischer Vermerk mit Ihrer internen Kontonummer. Er verhindert, dass gelöschte Daten wieder erscheinen.

> Wählen Sie ein helles oder dunkles Farbschema, merkt sich der Browser auch diese Einstellung. Sie wird nicht an LILLY übertragen und entfällt, sobald Sie wieder „System“ wählen. Bei der Anmeldung über Google oder GitHub merkt sich der Browser-Tab bis zur Rückkehr, welche Seite Sie öffnen wollten.

Der letzte Satz geht über die Absprache hinaus. Er steht schon im Dateninventar und macht den Abschnitt vollständig. Holger prüft den Text vor dem Merge.

- [ ] **Step 2: Test ausführen**

Run: `python -m unittest scripts.tests.test_privacy_policy`
Expected: FAIL mit dem Hinweis auf Text und Version

- [ ] **Step 3: Nur den Prüfwert in `REVIEWED` übernehmen.** Die Version bleibt `2027-01-01`. Der Test ist danach grün.

- [ ] **Step 4: Dateninventar ergänzen**

Neue Zeile „Browser `localStorage`“: Farbschema ohne Personenbezug, bleibt bis zur Wahl von „System“; Sitzungsvermerk mit interner Kontonummer, bleibt nach dem Abmelden. Die Zeile zur Browser-Bereinigung nennt, dass der App-Cache danach ohne Benutzerdaten neu gefüllt wird.

- [ ] **Step 5: Commit** `Chore: Describe the data that stays in the browser`

---

### Task 10: Browsertests, Dokumentation und Abnahme

**Files:**
- Create: `frontend/e2e/app-shell.spec.ts`
- Modify: `frontend/e2e/pwa-helpers.ts`, `pwa-offline.spec.ts`, `pwa-resilience.spec.ts`, `pwa-update.spec.ts`, `collection.spec.ts`, `collection-paging.spec.ts`, `admin-import.spec.ts`, `mobile-navigation.spec.ts`, `contrast.spec.ts`, `.github/workflows/playwright-e2e.yml:81`
- Modify: `docs/requirements.md`, `uxdesign.md`, `architecture.md`, `screens.json`, `components.json`

- [ ] **Step 1: Vorhandene Tests anpassen**

`pwa-helpers.ts` bekommt `expectSyncState(page: Page, state: SyncState, timeout = 15_000)`, das `data-state` von `sync-status` prüft. Eine fehlende Zeile allein beweist nichts, weil wartende Änderungen erst nach 2 Sekunden erscheinen.

- Alle Stellen mit `offline-status` und „Synchronisiert“, „ausstehend“, „Konflikt“ oder „Offline“ nutzen `expectSyncState`. Klicks gehen auf `offline-status-action`. `pwa-resilience.spec.ts:57` prüft „101 Änderungen warten“.
- `collection.spec.ts:221`: Statt der Überlappung prüft der Test offline, dass Zeile und Filterleiste untereinander liegen und der letzte Knopf des Filterbereichs erreichbar ist.
- `mobile-navigation.spec.ts`: `/Modus wechseln$/` wird `/^Farbschema/`. Der Test zum Seitenende prüft nur noch die Fußzeile.
- `contrast.spec.ts`: offenes Farbschema-Menü, sichtbare Zeile offline und hervorgehobenes Heft in beiden Themes.

- [ ] **Step 2: Neue Tests schreiben** (`app-shell.spec.ts`)

- **Farbschema:** „Dunkel“ wählen. Neu laden, ein neuer Tab und ein neuer Kontext mit demselben `storageState` bleiben dunkel. Bei „System“ folgt die offene Seite `emulateMedia` ohne Neuladen.
- **Erstes Bild:** Alle Dateien unter `/_app/immutable/**/*.js` blockieren, System hell, Auswahl dunkel: `data-theme` und die Hintergrundfarbe von `body` sind trotzdem dunkel. `watchOwnOrigin` meldet keinen Verstoß gegen die CSP.
- **Offline direkt:** In einem frischen Kontext anmelden, nur `/` laden, `waitForOfflineData` abwarten, offline gehen. `/collection`, `/collection?status=owned`, `/collection/add` und `/collection/add?series=maddrax` zeigen ihre eigene Überschrift und die gespeicherten Daten, `/` die Übersicht. Die Adresse bleibt gleich. `/login` führt zu `/`. In einem zweiten Kontext ohne Anmeldung zeigt `/login` offline das Formular. WebKit überspringen, wie in `pwa-offline.spec.ts`.
- **Zeile:** Besucher sehen bei 375 px auf `/register` nichts, auch nicht offline. Auf `/collection`, `/collection/add?series=maddrax`, einer Heftseite und `/profile` ist offline bei 320 und 375 px jedes Bedienelement beim Scrollen erreichbar. Mit einem per `route` erzwungenen Fehler beim Abgleich erscheint „Synchronisierung fehlgeschlagen“, nach dem Aufheben verschwindet die Zeile.
- **Profil:** Eine Änderung über die API anlegen, „Jetzt synchronisieren“ drücken: Der Zeitpunkt ändert sich, und die Sammlung zeigt die Änderung danach auch offline.
- **Tastatur:** Der erste Tab-Schritt auf `/collection` erreicht den Sprunglink, Enter und Tab führen zum ersten Element im Inhalt. Nach einem Klick auf „Tausch“ stimmt der Titel, und der nächste Tab-Schritt erreicht wieder den Sprunglink.
- **Serie:** Auf `/series/john-sinclair` Heft 90 über die Nummer zeigen: Die Adresse enthält `page=2`, die Karte ist im Bild und hat den Fokus. Nach dem Neuladen und nach „Zurück“ passen Adresse und Liste zueinander.

In `pwa-update.spec.ts` kommt der Fall aus Review Focus 1 dazu: Build A ist aktiv, der Server liefert Build B, `/collection` online laden, offline neu laden. Die Sammlung ist bedienbar. Nach „Jetzt aktualisieren“ gilt dasselbe. Ein zweiter Fall prüft Review Focus 3: Bei 320 px stehen Update-Hinweis und „Offline“ untereinander, und jedes Feld der Filterleiste ist erreichbar.

- [ ] **Step 3: CI ergänzen**

In `playwright-e2e.yml` laufen `e2e/app-shell.spec.ts` und `e2e/layout-width.spec.ts` auch im Projekt `mobile-chrome`.

- [ ] **Step 4: Dokumentation anpassen**

- `requirements.md`: SV-018, UX-007, UX-012, UX-015 und PWA-002 bei den verwandten Anforderungen.
- `architecture.md`, 7.2: vorab gespeicherte Seiten, Verhalten nach einem Update, Zustände der Zeile, manueller Abgleich. 5.2: `issue_number` bei den Heften einer Serie.
- `uxdesign.md`: Farbschema-Menü, Zeile, Fußzeile, „Auf diesem Gerät“, Sprunglink, Hervorhebung, Serienseite mit Heftnummer.
- `screens.json`, `components.json`: `ThemeMenu`, `OfflineStatus`, `DeviceSettings`, geänderte Seitennavigation.

- [ ] **Step 5: E2E-Stack auf freien Ports starten und testen**

Auf Holgers Rechner belegt Herd Port 80. Eine Override-Datei in `.tmp/` legt Caddy und Mailpit auf freie Ports (`ports: !override`) und setzt `APP_BASE_URL`. Dazu `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL` und `MAILPIT_API_URL` setzen.

Run: `npx playwright test --project=chromium`, `--project=firefox`, `--project=webkit`, `npm run test:e2e:mobile`, `npm run test:pwa:update`, `npm run test:lighthouse`
Expected: PASS. Die Läufe teilen sich Datenbank und Testkonten und laufen deshalb nacheinander.

- [ ] **Step 6: Übrige Prüfungen ausführen**

Diese drei Gruppen sind unabhängig und können gleichzeitig laufen:

- Rust: `cargo fmt --check --all`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo test --locked --workspace`, `python scripts/openapi.py --check`
- `frontend/`: `npm run format:check`, `npm run lint`, `npm run check`, `npm run test:coverage`, `npm run build`
- Python: `python -m unittest discover -s scripts/tests -p "test_*.py"`

Expected: PASS. Unter Windows schlagen einige Skripttests schon auf `main` fehl; es dürfen keine neuen dazukommen.

- [ ] **Step 7: Von Hand prüfen**

In Chrome bei 320, 375 und 1280 px, hell und dunkel: Farbschema wechseln und neu laden, `/collection` offline öffnen, ein Heft offline ändern und wieder online gehen, einen Konflikt lösen, `/series/john-sinclair` durchblättern und zu Heft 1234 springen, die Seite nur mit der Tastatur bedienen.

- [ ] **Step 8: Commit** `Chore: Cover the app frame in browser tests and documentation`

## Abschluss

PR-Titel: `Fix: Make the frame of the app reliable on every page`. Der Text nennt `Closes #191`, `Closes #196`, `Closes #201`, `Closes #206` und `Closes #217`, dazu:

- keine Migration, keine neue Einstellung, `issue_number` als neuer Parameter von `GET /api/v1/series/{slug}/issues`
- Abschnitt 9 der Datenschutzerklärung ist neu, die Version bleibt
- Installierte Apps brauchen einmal „Jetzt aktualisieren“, bevor sich alle vier Seiten offline öffnen.

Pushen und den PR öffnen erst nach Freigabe durch Holger, weil ein Merge nach Produktion deployt.
