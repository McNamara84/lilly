# Umsetzungsplan: „Meldungen, Fehler und Lesbarkeit“

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Ziel:** Wer in LILLY etwas tut, sieht das Ergebnis sofort dort, wo geklickt wurde, auf Deutsch, gut lesbar und mit einem Hinweis, wie es weitergeht. Das gilt auch, wenn eine Seite oder ein Inhalt nicht existiert.

**Architektur:** Jeder Fehler der API bekommt einen stabilen `code`. Das Frontend übersetzt ihn an einer einzigen Stelle und zeigt nie den Text der API. Eine kleine Komponente zeigt Erfolg und Fehler direkt am Knopf, eine zweite die Hinweise für fehlende Seiten und Inhalte. Alle Farben für Texte, Felder und Meldungen kommen aus Theme-Variablen.

**Technik:** Svelte 5 (Runes), SvelteKit 3.7, Tailwind 4, Vitest, Playwright, Rust/Axum, utoipa

**Vorgabe:** die vier Issues und der Abschnitt [Entscheidungen](#entscheidungen)

| Issue | Inhalt | Aufgabe |
|---|---|---|
| [#197](https://github.com/McNamara84/lilly/issues/197) `UX-008` | Fehlermeldungen auf Deutsch | 1, 2, 3, 4 |
| [#198](https://github.com/McNamara84/lilly/issues/198) `UX-009` | Kontrast von Feldern, Links und Meldungen | 5 |
| [#199](https://github.com/McNamara84/lilly/issues/199) `UX-010` | Meldungen dort, wo man klickt | 6 |
| [#207](https://github.com/McNamara84/lilly/issues/207) `UX-013` | Deutsche Fehlerseite | 7 |

## Entscheidungen

Mit Holger am 29.12.2026 abgestimmt:

1. **Umfang:** Diese vier Issues kommen in einen PR. #196 (Theme merken) und #217 (Kopfzeile) bleiben für später.
2. **Ort der Meldungen:** Erfolg und Fehler stehen direkt am benutzten Knopf und bleiben bis zur nächsten Aktion. Der Toast in `/collection/add` bleibt, wie er ist.
3. **Seiten:** Profil, CSV-Import, Sammelauswahl der Wünsche und die Heftseite. Dort ersetzt eine Fehlermeldung nach dem Speichern heute die ganze Seite samt eingetippter Notiz.
4. **Adminbereich:** Alle Meldungen der Adminseiten werden deutsch. Technische Texte des Importers bleiben im Original und heißen „Technische Details“.

Beim Planen festgelegt, bitte beim Lesen prüfen:

5. **Die API bleibt englisch:** `error` ist weiter ein kurzer englischer Text für Entwickler. Übersetzt wird im Frontend anhand von `code`. Das bereitet auch die englische Oberfläche vor.
6. **Allgemeine Codes:** Fehler ohne eigenen Text für Mitglieder erhalten den Code ihres Status, etwa `not_found`. Eigene Codes gibt es nur, wo die Meldung mehr sagen kann. So müssen nicht 130 Stellen einzeln benannt werden.
7. **Aufbau einer Meldung:** Ohne eigenen Text nennt die Seite, was nicht ging, und LILLY ergänzt den nächsten Schritt: „Der Tausch konnte nicht geladen werden. LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.“
8. **Farben:** Links sind hell `brand-700`, dunkel `brand-400`, und unterstrichen. Weiße Schrift auf Cyan wird schwarz, wie schon auf rund 30 anderen Knöpfen. Die Markenfarbe ändert sich nicht.
9. **Heftseite:** Sie bestätigt künftig auch Erfolge („Gespeichert.“). Bisher passiert beim Speichern sichtbar nichts.
10. **Unbekannt oder nicht erlaubt:** Fremde Tausche, Unterhaltungen und private Profile zeigen denselben Text wie nicht vorhandene. Sonst ließe sich herausfinden, was existiert.
11. **Statuscode 404:** Unbekannte Adressen liefern echtes 404. Ein unbekanntes Heft unter `/issues/999999` antwortet weiter mit 200, weil erst der Browser die Daten lädt.
12. **Fokusrahmen:** Er bekommt die Linkfarbe. Mit `brand-500` erreicht er auf hellem Grund nur 2,3:1.

**Nicht enthalten:**

- Ort der Meldungen auf anderen Seiten, etwa Wunschliste, Tauschangebote und Admin. Ihre Texte und Farben ändern sich trotzdem.
- Importstatus wie `completed` auf den Adminseiten. Das sind keine Fehlermeldungen.
- Das Schild „Synchronisiert“ ([#206](https://github.com/McNamara84/lilly/issues/206)), Platzhalter ([#208](https://github.com/McNamara84/lilly/issues/208)), neue Import-Adapter

## Global Constraints

- Branch `fix/messages` in einem eigenen Worktree, abgezweigt von `origin/main` bei `2ea121d`.
- Code, Kommentare und Commits auf Englisch; Oberfläche und Pläne auf Deutsch, Anrede „du“.
- Commit-Titel beginnen mit `Feature:`, `Fix:`, `Refactor:` oder `Chore:`.
- Svelte 5 Runes und TypeScript, keine Stores und kein `$:`. API-Aufrufe nur über `src/lib/api/`.
- WCAG 2.1 AA in beiden Themes: Text 4,5:1, große Schrift, Felder und Balken 3:1.
- Neuer und geänderter Code erreicht mindestens 80 % Testabdeckung.
- Keine Migration, keine neue Abhängigkeit, keine neue Einstellung.
- Vorhandene Codes und Statuscodes ändern sich nicht. Offene Tabs mit altem Frontend funktionieren weiter.
- Neue Codes folgen ihrer Umgebung: groß bei Anmeldung und Konto (`LOGIN_FAILED`), sonst klein (`photo_too_large`).
- Der Text der Datenschutzerklärung ändert sich nicht; `scripts/tests/test_privacy_policy.py` bleibt unverändert grün.
- Nach jeder API-Änderung `python scripts/openapi.py` ausführen und `docs/openapi.json` mit committen.
- Ein Merge nach `main` deployt nach Produktion.

**Tests vorbereiten:** Frontend-Befehle laufen in `frontend/`. Backend-Tests brauchen den Container und die drei Variablen aus [CONTRIBUTING.md](../CONTRIBUTING.md#development-environment). Ohne `DATABASE_URL` überspringen sie sich selbst und sind trotzdem grün. Die Browsertests passt erst Aufgabe 8 an.

## Review Focus

1. **Die Verbindung bricht beim Speichern einer Notiz ab:** Die Meldung ist deutsch, und Notiz, Zustand und Status stehen noch im Formular. → Aufgabe 6
2. **Alle ausgewählten Wünsche werden abgelehnt:** Die Liste ist danach leer, die Meldung bleibt trotzdem stehen. → Aufgabe 6
3. **Zweimal dieselbe Aktion mit demselben Ergebnis:** Die Meldung verschwindet beim Klick und erscheint neu, auch für Screenreader. → Aufgabe 6
4. **Der Knopf liegt ganz unten auf dem Handy:** Die Meldung darunter steht nicht hinter der Navigationsleiste. → Aufgaben 6 und 8
5. **Ein Offline-Konflikt stammt aus der Zeit vor dem Update:** Auf dem Gerät liegt noch der englische Text, angezeigt wird ein deutscher. → Aufgabe 3

## Dateien

| Datei | Aufgabe der Datei |
|---|---|
| `backend/src/error_codes.rs` (neu) | Liste aller Codes und allgemeiner Code je Status |
| `backend/src/error.rs`, `openapi.rs` | `code` in jeder Fehlerantwort und als Aufzählung im Vertrag |
| `frontend/src/lib/errors/messages.ts` (neu) | Deutscher Text je Code |
| `frontend/src/lib/errors/index.ts` (neu) | Fehlerklassen und `errorMessage()` |
| `frontend/src/lib/utils/waiting-time.ts` (neu) | „42 Sekunden“, „15 Minuten“ |
| `frontend/src/lib/components/ui/ActionMessage.svelte` (neu) | Erfolg oder Fehler am Knopf |
| `frontend/src/lib/components/ui/PageNotice.svelte` (neu) | Hinweis statt Seiteninhalt |
| `frontend/src/routes/+error.svelte`, `frontend/src/error.html` (neu) | Fehlerseite und ihr Notbehelf |
| `frontend/src/app.css` | Variablen für Links, Meldungen, Felder und Balken |
| `frontend/test-support/contrast.ts`, `frontend/e2e/contrast.ts` (neu) | Kontrast berechnen und auf einer Seite messen |

---

### Task 1: Jeder API-Fehler hat einen Code

**Files:**
- Create: `backend/src/error_codes.rs`
- Modify: `backend/src/error.rs`, `backend/src/openapi.rs`, `backend/src/main.rs` (Modul), `backend/src/routes/{auth,account_erasure,media,collection,admin}.rs`, `backend/src/services/import.rs`, `docs/api.md`, `docs/openapi.json`
- Test: in denselben Rust-Dateien

**Interfaces:**
- Produces in `error_codes.rs`:

```rust
/// Every value that `code` can have in an error or a sync result. The frontend has a German text
/// for each of them, see `frontend/src/lib/errors/messages.ts`.
pub const ERROR_CODES: &[&str];

/// Used when an error has no code of its own.
pub fn default_code(status: StatusCode) -> &'static str;
```

- Produces in `error.rs`: `AppError::code(&self) -> &str`, dazu die Varianten `UnauthorizedWithCode { message, code }` und `PayloadTooLargeWithCode { message, code }` nach dem Muster von `ConflictWithCode`.
- `openapi::ApiError.code` ist nicht mehr optional. Im Vertrag ist `code` eine Aufzählung aus `ERROR_CODES`.

- [ ] **Step 1: Fehlschlagende Tests schreiben**

| Status | `default_code` |
|---|---|
| 400, 422, übrige 4xx | `invalid_request` |
| 401 | `unauthorized` |
| 403 | `forbidden` |
| 404 | `not_found` |
| 405 | `method_not_allowed` |
| 409 | `conflict` |
| 413 | `payload_too_large` |
| 415 | `unsupported_media_type` |
| 429 | `RATE_LIMITED` |
| 5xx | `internal_error` |

- `error.rs`: Jede Variante antwortet mit `code`. `Validation` liefert `validation_failed` und weiterhin `fields`. `Forbidden { code: None }` liefert `forbidden`.
- `openapi.rs`: Ungültiges JSON (422), falscher Inhaltstyp (415) und eine unbekannte Adresse unter `/api` (404) enthalten nach `normalize_errors` ebenfalls `code`. Der Vertrag nennt genau `ERROR_CODES`, sortiert und ohne Doppelte.
- `collection.rs`: Ein Sync-Ergebnis zu einem unbekannten Heft hat den Code `not_found` statt `null`.
- Neue eigene Codes, je ein Test an der Route:

| Code | Stelle |
|---|---|
| `LOGIN_FAILED` | falsche E-Mail-Adresse oder falsches Passwort in `auth.rs`, beide mit gleicher Antwort |
| `PASSWORD_INCORRECT` | falsches Passwort bei der erneuten Bestätigung in `account_erasure.rs` |
| `copy_already_exists` | gleiche Exemplarnummer in `collection.rs` |
| `photo_unsupported` | `MediaError::Unsupported` und `Invalid` |
| `photo_too_large` | `MediaError::TooLarge` und beide Größenprüfungen in `media.rs` |
| `photo_limit_reached` | vier Fotos vorhanden, auch bei gleichzeitigem Upload |
| `import_in_progress` | laufender Import derselben Serie |
| `import_already_scheduled` | gleicher geplanter Import |
| `import_finished` | Abbruch eines beendeten Imports |
| `import_not_retryable` | Wiederholung im falschen Status oder mit anderer Quelle |
| `import_source_conflict` | Quelle und Serie passen nicht zusammen |

- [ ] **Step 2: Tests ausführen**

Run: `cargo test --locked -p lilly-backend error`, `cargo test --locked -p lilly-backend openapi`, `cargo test --locked -p lilly-backend routes::`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

- `into_response` nutzt `self.code()` für alle Varianten. Dort steht auch `debug_assert!(ERROR_CODES.contains(&code))`, damit jeder Backend-Test einen vergessenen Eintrag meldet.
- `sync_result_from_error` übernimmt `code()` für alle Varianten.
- Codes, die nur in Importzeilen stehen (`transferRowReason`), gehören nicht in die Liste. Die Codes für die ganze Datei, etwa `invalid_csv_header`, gehören hinein.
- `api.md`: `code` ist immer vorhanden, `error` ist für Entwickler und kann sich ändern.
- `python scripts/openapi.py`

- [ ] **Step 4: Tests ausführen**

Run: `cargo test --locked --workspace`, `python scripts/openapi.py --check`
Expected: PASS

- [ ] **Step 5: Commit** `Feature: Give every API error a stable code`

---

### Task 2: Fehler an einer Stelle übersetzen

**Files:**
- Create: `frontend/src/lib/errors/index.ts`, `frontend/src/lib/errors/messages.ts`, `frontend/src/lib/utils/waiting-time.ts`
- Modify: alle Clients in `frontend/src/lib/api/` mit eigenem `handleResponse` oder `errorMessage`, `frontend/src/lib/{passkeys,two-factor}/errors.ts`, `frontend/src/lib/offline/{queue,database,pwa.svelte}.ts`
- Test: `frontend/tests/errors.test.ts`, `waiting-time.test.ts`, alle vorhandenen `*-api.test.ts`

**Interfaces:**
- Consumes: `code` in jeder Fehlerantwort und die Aufzählung in `docs/openapi.json` (Aufgabe 1)
- Produces in `lib/errors/index.ts`:

```ts
/** Its message is German and written for members. Only such messages reach the page. */
export class UserError extends Error {}

export class ApiError extends UserError {
	readonly status: number;
	readonly code?: string;
	readonly fields?: Record<string, string>;
	readonly retry_after_seconds?: number;
}

/** Also understands answers without JSON, for example from the proxy during a deployment. */
export function apiErrorFrom(response: Response): Promise<ApiError>;
/** For answers that did not come through `fetch`, and for rejected sync results. */
export function apiErrorFromBody(status: number, body: unknown): ApiError;
/** `fallback` is one German sentence that says what did not work. The next step is added. */
export function errorMessage(cause: unknown, fallback: string): string;
```

- Produces: `messagesByCode: Record<string, string>` in `messages.ts`; `waitingTime(seconds: number): string` in `waiting-time.ts`

- [ ] **Step 1: Fehlschlagende Tests für `errorMessage` schreiben**

Mit dem Satz „Der Tausch konnte nicht geladen werden.“:

| Ursache | Meldung |
|---|---|
| Code mit eigenem Text | nur dieser Text |
| 401 ohne eigenen Text | „Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.“ |
| 429 mit 42 Sekunden | „Zu viele Anfragen. Bitte warte 42 Sekunden.“ |
| 429 ohne Angabe | „Zu viele Anfragen. Bitte warte einen Moment.“ |
| 400, 413, 415, 422 | Satz + „Bitte prüfe deine Eingaben.“ |
| 403 | Satz + „Dir fehlt die Berechtigung dafür.“ |
| 404 | Satz + „Das gibt es nicht mehr.“ |
| 409 | Satz + „Der Stand hat sich inzwischen geändert. Bitte lade die Seite neu.“ |
| 500; 502 mit HTML | Satz + „Bitte versuche es in ein paar Minuten erneut.“ |
| `TypeError('Failed to fetch')` | Satz + „LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.“ |
| anderer `UserError` | dessen Text |
| `DOMException`, Zeichenkette, `null` | Satz + „Bitte versuche es erneut.“ |

- `waitingTime`: 1 → „eine Sekunde“, 42 → „42 Sekunden“, 60 → „eine Minute“, 61 → „2 Minuten“, 900 → „15 Minuten“, 3600 → „eine Stunde“, 86400 → „24 Stunden“.
- Vollständigkeit:

```ts
const GENERIC = ['RATE_LIMITED', 'conflict', 'forbidden', 'internal_error', 'invalid_request',
	'method_not_allowed', 'not_found', 'payload_too_large', 'unauthorized',
	'unsupported_media_type', 'validation_failed'];

it('has a German text for every code of the API', () => {
	const documented = contract.components.schemas.ApiError.properties.code.enum;
	expect(Object.keys(messagesByCode).sort()).toEqual(
		documented.filter((code) => !GENERIC.includes(code)).sort()
	);
});
```

- [ ] **Step 2: Tests der Clients umstellen**

Jeder Client wirft bei `{ error: 'Resource not found', code: 'not_found' }` mit 404 einen `ApiError` mit `status` und `code`. Keine Meldung enthält „Resource not found“ oder „An unexpected error occurred“. `media.ts` verhält sich beim Upload über `XMLHttpRequest` ebenso.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/errors.test.ts tests/waiting-time.test.ts tests/*-api*.test.ts tests/passkeys-browser.test.ts tests/offline-*.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Texte je Code: siehe [Anhang](#anhang-texte-je-code). Er enthält alle Codes, die nicht allgemein sind.
- Alle Clients nutzen `apiErrorFrom`. `AdminApiError`, `CollectionApiError` und die Schnittstelle `ApiError` in `auth.ts` entfallen.
- `PasskeyError`, `PasskeyCancelled`, `TwoFactorError`, `TransferError`, `FeedbackError` und `ReportError` bleiben und erben von `UserError`. Ihre Texte je Code ziehen nach `messages.ts` um. Bei ihnen bleiben nur Sätze ohne Code der API, etwa je Status oder für Abbrüche im Browser. Wartezeiten nennen sie über `waitingTime`.
- Deutsche `new Error(…)` in `src/lib` werden zu `new UserError(…)`. Englische bleiben `Error` und erreichen die Oberfläche nicht mehr.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3, dazu `npm run check`
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Translate API errors in one place`

---

### Task 3: Seiten zeigen nur noch deutsche Meldungen

**Files:**
- Modify: alle `.svelte`-Dateien, die `cause.message` oder Ähnliches anzeigen (rund 70 Stellen, ohne `routes/admin/`), `frontend/src/lib/offline/status.svelte.ts`, `frontend/src/lib/components/offline/OfflineStatus.svelte`
- Test: `frontend/tests/error-usage.test.ts` (neu), die Tests der geänderten Seiten und Komponenten

**Interfaces:**
- Consumes: `errorMessage`, `UserError`, `messagesByCode` (Aufgabe 2)

- [ ] **Step 1: Fehlschlagenden Wächtertest schreiben**

```ts
const RAW_MESSAGE =
	/\b(?:cause|caught|error|err|e|apiError)(?:\s+as\s+[^)]*\))?\??\.message\b/;

it.each(componentFiles)('%s does not show the message of an error directly', (file) => {
	expect(readFileSync(file, 'utf8')).not.toMatch(RAW_MESSAGE);
});

it.each(['cause instanceof Error ? cause.message : x', '(cause as ReportError).message', 'page.error?.message'])(
	'would find %s', (code) => expect(code).toMatch(RAW_MESSAGE)
);
```

`componentFiles` sind alle `.svelte` und `.svelte.ts` unter `src/`, bis Aufgabe 4 ohne `routes/admin/`.

- [ ] **Step 2: Fehlschlagende Tests für einzelne Stellen schreiben**

- Für die fünf Beispiele aus #197: vergebenes Exemplar entfernen, beschädigtes Foto, unbekannter Tausch, unbekanntes Heft, `/account/deletion` ohne laufende Löschung. Erwartet wird jeweils der Text aus dem Anhang oder der Satz mit dem nächsten Schritt.
- `/login` mit falschem Passwort: „E-Mail-Adresse oder Passwort stimmt nicht.“
- `/profile`: Lehnt der Server ein Feld ab, steht am Feld „Bitte prüfe diese Angabe.“ statt des englischen Texts aus `fields`. Ebenso bei Registrierung, neuem Passwort und Wiederherstellung.
- `OfflineStatus`: Ein gespeicherter Konflikt mit `error: 'Collection entry 7 not found'` und `code: null` zeigt „Die Änderung konnte nicht synchronisiert werden.“ Mit `code: 'entry_reserved_by_trade'` erscheint dessen Text.
- `syncError` nach `TypeError('Failed to fetch')` nennt die fehlende Verbindung.

- [ ] **Step 3: Tests ausführen**

Run: `npm run test`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Muster: `error = errorMessage(cause, 'Der Tausch konnte nicht geladen werden.')`. Der Satz endet mit einem Punkt und nennt keine Ursache. Kürzel wie „Fehler beim Speichern“ werden zu ganzen Sätzen.
- `ConfirmDialog` nutzt als Satz „Das hat nicht geklappt.“
- Konflikte übersetzt erst die Anzeige anhand von `code`. Der gespeicherte Text bleibt unbenutzt, eine Umwandlung alter Einträge ist nicht nötig.
- Die Auswertung bestimmter Codes, etwa in `explainChange` und `TradeRating`, bleibt.

- [ ] **Step 5: Tests ausführen**

Run: `npm run test`, `npm run check`
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Show error messages in German`

---

### Task 4: Deutsche Meldungen im Adminbereich

**Files:**
- Modify: `frontend/src/routes/admin/import/+page.svelte`, `admin/import/[id]/+page.svelte`, `admin/series/+page.svelte`, `admin/warnings/+page.svelte`, `admin/reports/+page.svelte`, `frontend/src/lib/components/admin/ReleaseCard.svelte`
- Test: `frontend/tests/admin-*.test.ts`, `error-usage.test.ts`

**Interfaces:**
- Consumes: `errorMessage`, `messagesByCode` (Aufgabe 2)

- [ ] **Step 1: Fehlschlagende Tests schreiben**

- `error-usage.test.ts` prüft auch `routes/admin/`.
- Statt „Failed to load data“, „Import failed“, „Invalid import job ID“, „Activation failed“, „Cancellation failed“ und „Retry failed“ erscheinen deutsche Sätze.
- `ReleaseCard` zeigt je Grund den Text zu `reason.code`, ohne Code in Klammern.
- Ein fehlgeschlagener Import zeigt „Der Import ist fehlgeschlagen.“, darunter „Technische Details:“ und den Originaltext mit `lang="en"`. Dasselbe gilt für die Fehlerliste, die Prüfliste und „Hinweise“.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/error-usage.test.ts tests/admin-*.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen.** Die Testid `error-detail` bleibt am Originaltext.

- [ ] **Step 4: Tests ausführen**

Run: wie Step 2
Expected: PASS

- [ ] **Step 5: Commit** `Fix: Show messages of the admin pages in German`

---

### Task 5: Lesbare Farben in beiden Themes

**Files:**
- Create: `frontend/test-support/contrast.ts`, `frontend/e2e/contrast.ts`, `frontend/e2e/contrast.spec.ts`
- Modify: `frontend/src/app.css`, `docs/design-tokens.json`, alle Komponenten mit `--glass-border` an Feldern, `brand-500` als Textfarbe, `--color-error` oder `--color-success` als Textfarbe oder festen Farbwerten
- Test: `frontend/tests/contrast.test.ts`, `frontend/tests/error-usage.test.ts`

**Interfaces:**
- Produces in `app.css`:

| Variable oder Klasse | Hell | Dunkel | Zweck |
|---|---|---|---|
| `--link` | `#0e7490` | `#22d3ee` | Links, farbige Zahlen, Fokusrahmen |
| `--color-error-foreground` (vorhanden) | `#b91c1c` | `#f87171` | Fehlertexte |
| `--color-success-foreground` | `#047857` | `#34d399` | Erfolgstexte |
| `--track-border` | `--text-tertiary` | `--text-tertiary` | Rand leerer Balken |
| `.link` | `--link`, unterstrichen | ebenso | Links im Text |
| `.track` | `--surface-overlay` mit Rand | ebenso | Hintergrund aller Balken |
| `.input` (vorhanden) | | | alle Felder |

- Produces in `test-support/contrast.ts`:

```ts
/** Red, green and blue from 0 to 255, alpha from 0 to 1. */
export type Rgba = readonly [number, number, number, number];
export function blend(top: Rgba, below: Rgba): Rgba;
export function contrastRatio(first: Rgba, second: Rgba): number;
```

- Produces in `e2e/contrast.ts`: `expectReadable(page: Page): Promise<void>`

- [ ] **Step 1: Fehlschlagende Unit-Tests schreiben**

- `contrastRatio`: Weiß auf `#06b6d4` ergibt 2,43, Schwarz auf `#06b6d4` 8,65, jeweils auf zwei Stellen. Die Reihenfolge ist egal.
- `blend`: Weiß mit 60 % über `#000000` ergibt 153, 153, 153 mit Alpha 1.
- `error-usage.test.ts`: Keine `.svelte`-Datei enthält einen festen Farbwert `#rrggbb` oder `rgba(`, ausgenommen `TwoFactorSettings.svelte` (QR-Code), `SignInMethods.svelte` (Logo von Google), `SeriesLogo.svelte` und `IssueCover.svelte` (Flächen hinter Bildern). Jede fest benannte Variable ist in `app.css` oder in der Komponente definiert. Heute fehlen `--color-error-100`, `--color-error-700` und `--border-default`; drei Adminseiten zeigen Fehler deshalb ohne Farbe.

- [ ] **Step 2: Fehlschlagenden Browsertest schreiben**

`expectReadable` misst im Browser jedes sichtbare Textelement, jedes Feld und jeden Balken:

- Den Hintergrund bilden alle halbtransparenten Flächen vom Element bis zum `body`, übereinandergelegt mit `blend`. So sind auch die Fälle abgedeckt, die axe als „incomplete“ meldet.
- Farben rechnet ein Canvas von 1 × 1 Pixel in RGBA um, weil Tailwind auch `oklab()` und `color-mix()` erzeugt.
- Grenzen: Text 4,5, ab 24 px oder fett ab 18,66 px 3, Rand oder Fläche eines Feldes und Rand eines Balkens 3.
- Übersprungen werden gesperrte Elemente, nur für Screenreader bestimmte Texte und Texte auf Bildern.
- Die Meldung bei einem Fehler nennt Selektor, Farben und Verhältnis.

`contrast.spec.ts` prüft in Chromium hell und dunkel: `/login`, `/register`, `/forgot-password`, `/reset-password`, `/privacy`, `/`, `/collection`, `/collection/add`, `/collection/import`, `/trades`, `/trades/wanted/add`, `/messages`, `/profile`, eine Serie, ein Heft und `/admin/import`. Auf `/login`, `/register` und `/profile` auch mit sichtbaren Fehlern. Auf `/` ist mindestens ein Balken bei 0 %.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/contrast.test.ts tests/error-usage.test.ts`; Browsertest gegen den Stack aus Aufgabe 8: `npx playwright test --project=chromium e2e/contrast.spec.ts`
Expected: FAIL, der Browsertest nennt unter anderem die Felder in `/trades/wanted/add`

- [ ] **Step 4: Umsetzen**

- Alle Felder außer Kontrollkästchen, Auswahlknöpfen und Dateifeldern erhalten `.input`. Einzelne Größen bleiben als Utility. Die Klasse `select` in `/collection/import` hat keine Stile und entfällt.
- Weiß auf `brand-500` wird Schwarz: Seitenzahlen in `/series/[slug]` und drei Knöpfe unter `/admin/import`.
- „Bereits auf der Wunschliste“ nutzt `--color-warning` statt `--color-status-wanted` (2,15:1). Diese Stelle nennt das Issue nicht, der Test findet sie.
- Links erhalten `.link`. Navigation, Karten und Knöpfe bleiben ohne Unterstreichung.
- `design-tokens.json` nennt die neuen Werte.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Make fields, links and messages readable in both themes`

---

### Task 6: Meldungen direkt am Knopf

**Files:**
- Create: `frontend/src/lib/components/ui/ActionMessage.svelte`
- Modify: `frontend/src/routes/profile/+page.svelte`, `collection/import/+page.svelte`, `trades/wanted/add/+page.svelte`, `issues/[id]/+page.svelte`
- Test: `frontend/tests/action-message.test.ts`, `profile-page.test.ts`, `collection-transfer-pages.test.ts`, `wanted-add-page.test.ts`, `issue-detail-page.test.ts`

**Interfaces:**
- Consumes: `errorMessage` (Aufgabe 2), `--color-error-foreground`, `--color-success-foreground` (Aufgabe 5)
- Produces:

```ts
export interface ActionResult {
	kind: 'success' | 'error';
	text: string;
}
interface Props {
	/** Set it to null when the action starts, so that the same text is announced again. */
	result: ActionResult | null;
	testid: string;
}
```

- [ ] **Step 1: Fehlschlagende Tests für die Komponente schreiben**

- Ein Bereich mit `role="status"` ist immer da, auch leer. Erfolg steht darin mit Häkchen.
- Fehler stehen außerhalb davon in `role="alert"` mit Warnsymbol. Es gibt nie beide Rollen für denselben Text und kein zusätzliches `aria-live`.
- Die Symbole haben `aria-hidden="true"`.
- Erscheint eine Meldung, ruft sie `scrollIntoView({ block: 'nearest' })` auf. Liegt sie schon im sichtbaren Bereich, bewegt sich nichts. `scroll-padding-bottom` aus `app.css` hält sie über der Navigationsleiste.
- Wechselt `result` von Text A über `null` zu Text A, entsteht das Element neu.

- [ ] **Step 2: Fehlschlagende Tests für die Seiten schreiben**

| Seite | Testid und Ort | Inhalt |
|---|---|---|
| `/profile` | `avatar-message` unter den Avatar-Knöpfen | Avatar gespeichert, entfernt, falsches Format, zu groß |
| | `profile-message` unter „Profildaten speichern“ | gespeichert oder Fehler |
| | `visibility-message` unter „Sichtbarkeit speichern“ | gespeichert oder Fehler |
| | `profile-error` oben | nur, wenn das Profil nicht geladen werden konnte |
| `/collection/import` | `export-message`, `template-message`, `preview-message` unter den jeweiligen Knöpfen | Fehler |
| | `job-message` im Ergebnis | Import starten, Status aktualisieren, Abschluss |
| | `transfer-error` oben | nur, wenn ein Auftrag aus der Adresse nicht geladen werden konnte |
| `/trades/wanted/add` | `selection-message` unter der Knopfzeile | „48 Hefte hinzugefügt, 2 bereits vorhanden, 1 abgelehnt.“ |
| `/issues/[id]` | `entry-message` unter „Speichern“ und „Hinzufügen“ | „Gespeichert.“, „Zur Sammlung hinzugefügt.“, „Exemplar entfernt.“ oder Fehler |

- Jede Aktion löscht nur ihre eigene Meldung und zeigt keine an anderer Stelle.
- Import: Nach „Datei prüfen“ ist bei Erfolg die Überschrift des Ergebnisses im sichtbaren Bereich. Die automatische Aktualisierung bewegt die Seite nicht.
- Wünsche: Anzahlen von 0 entfallen, ein einzelnes Heft heißt „1 Heft hinzugefügt.“ Werden alle Hefte abgelehnt und ist die Liste danach leer, bleibt die Meldung stehen. Ein Wechsel der Serie oder Seite entfernt sie.
- Heftseite:

```ts
it('keeps the form and the note when saving fails', async () => {
	vi.mocked(updateCollectionEntry).mockRejectedValueOnce(new TypeError('Failed to fetch'));
	await userEvent.type(screen.getByLabelText('Notizen'), 'Regal 3');
	await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
	expect(await screen.findByTestId('entry-message')).toHaveTextContent('nicht erreichbar');
	expect(screen.getByLabelText('Notizen')).toHaveValue('Regal 3');
	expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
});
```

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/action-message.test.ts tests/profile-page.test.ts tests/collection-transfer-pages.test.ts tests/wanted-add-page.test.ts tests/issue-detail-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Die gemeinsamen `error` und `success` im Profil und das gemeinsame `error` im Import werden durch je ein `ActionResult | null` pro Ort ersetzt.
- Auf der Heftseite trennt `loadError` das Laden vom Speichern. Der Wechsel zu einem Nachbarheft leert `entry-message`.
- `profile-success` entfällt.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 6: Commit** `Fix: Show the result of an action next to its button`

---

### Task 7: Fehlerseite und fehlende Inhalte

**Files:**
- Create: `frontend/src/lib/components/ui/PageNotice.svelte`, `frontend/src/routes/+error.svelte`, `frontend/src/error.html`
- Modify: `frontend/src/lib/components/messages/MessageThread.svelte`, in `frontend/src/routes/`: `issues/[id]`, `series/[slug]`, `trades/[id]`, `messages/[id]`, `users/[id]`, `users/[id]/collection`, `shared/[token]` (jeweils `+page.svelte`)
- Test: `frontend/tests/error-page.test.ts` (neu), die Tests der sieben Seiten, `message-thread.test.ts`

**Interfaces:**
- Consumes: `errorMessage`, `ApiError.status` (Aufgabe 2), `.link` (Aufgabe 5)
- Produces:

```ts
interface Props {
	heading: string;
	text: string;
	/** Offers "Erneut versuchen". Leave it out if trying again cannot help. */
	onretry?: () => void;
	testid: string;
}
```

- `MessageThread` erhält `onmissing?: () => void` und ruft es auf, wenn das erste Laden 404 ergibt.

- [ ] **Step 1: Fehlschlagende Tests für die Fehlerseite schreiben**

| Status | Überschrift und Titel | Text | Knopf |
|---|---|---|---|
| 404 | „Seite nicht gefunden“ | „Unter dieser Adresse gibt es nichts. Vielleicht ist der Link veraltet oder vertippt.“ | keiner |
| sonst | „Da ist etwas schiefgegangen“ | „LILLY konnte die Seite nicht anzeigen. Bitte versuche es erneut.“ | „Seite neu laden“ |

- Der Titel im Browser endet auf „ – LILLY“, die Überschrift ist die einzige `h1`.
- Beide Fälle verlinken „Zur Startseite“ und „Entdecken“.
- Der Text des Fehlers aus SvelteKit („Not Found“) erscheint nicht.

- [ ] **Step 2: Fehlschlagende Tests für fehlende Inhalte schreiben**

| Seite | Überschrift | Text |
|---|---|---|
| `/issues/[id]` | Heft nicht gefunden | Dieses Heft gibt es nicht, oder seine Serie ist noch nicht freigegeben. |
| `/series/[slug]` | Serie nicht gefunden | Diese Serie gibt es nicht, oder sie ist noch nicht freigegeben. |
| `/trades/[id]` | Tausch nicht gefunden | Diesen Tausch gibt es nicht, oder du bist nicht daran beteiligt. |
| `/messages/[id]` | Unterhaltung nicht gefunden | Diese Unterhaltung gibt es nicht, oder du bist nicht daran beteiligt. |
| `/users/[id]` | Profil nicht gefunden | Dieses Profil existiert nicht oder ist privat. |
| `/users/[id]/collection` | Sammlung nicht gefunden | Diese Sammlung existiert nicht oder ist privat. |
| `/shared/[token]` | Liste nicht gefunden | Dieser Link ist ungültig oder die Liste wird nicht mehr geteilt. |

- Der Hinweis erscheint bei 404 und bei ungültigen Kennungen wie `/issues/abc`. Der Titel der Seite nennt ihn.
- Bei jedem anderen Fehler steht dort die Meldung aus `errorMessage` mit „Erneut versuchen“. Der Knopf lädt nur die Daten neu.
- `/messages/999` zeigt weder Eingabefeld noch „Noch keine Nachrichten“. Scheitert das erste Laden aus einem anderen Grund, fehlt das Eingabefeld, bis ein Versuch oder die automatische Aktualisierung gelingt. Ein späterer Fehler lässt Verlauf und getippten Text stehen.
- Scheitert auf `/series/[slug]` nur das Laden einer Seite mit Heften, bleibt der Kopf der Serie stehen.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/error-page.test.ts tests/issue-detail-page.test.ts tests/series-slug-page.test.ts tests/trade-detail-page.test.ts tests/message-detail-page.test.ts tests/message-thread.test.ts tests/public-profile-pages.test.ts tests/shared-list-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Die Testids `private-profile`, `private-collection` und `shared-list-not-found` bleiben.
- `error.html` greift, wenn auch das Layout scheitert. Die Datei ist deutsch, kommt ohne Skript aus, folgt über `prefers-color-scheme` dem System und verlinkt die Startseite. Eigene Stile sind durch die Content Security Policy erlaubt.
- Der Service Worker bleibt unverändert: Er speichert nur erfolgreiche Antworten, und offline erscheint weiter `offline.html`.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 6: Commit** `Feature: Explain missing pages and content in German`

---

### Task 8: Browsertests, Dokumentation und Abnahme

**Files:**
- Create: `frontend/e2e/messages.spec.ts`
- Modify in `frontend/e2e/`: `profile.spec.ts`, `pwa-update.spec.ts` (`profile-success`), weitere Tests mit englischen Texten
- Modify in `docs/`: `requirements.md`, `uxdesign.md`, `components.json`, `screens.json`, `architecture.md`

- [ ] **Step 1: E2E-Stack auf freien Ports starten**

Auf Holgers Rechner belegt Herd Port 80. Eine Override-Datei in `.tmp/` legt Caddy und Mailpit auf freie Ports (`ports: !override`) und setzt `APP_BASE_URL`. Dazu `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL` und `MAILPIT_API_URL` setzen.

- [ ] **Step 2: Browsertests schreiben** (`messages.spec.ts`)

Bei 375 × 667 px, geprüft mit `toBeInViewport({ ratio: 1 })` und mit `elementFromPoint`, dass die untere Navigation nichts verdeckt:

- `/profile`: Profildaten und Sichtbarkeit speichern, Avatar mit falschem Format wählen.
- `/collection/import`: CSV mit falschen Spalten prüfen. Die Meldung nennt die Vorlage und trägt ein Symbol.
- `/trades/wanted/add`: zwei Wünsche hinzufügen.
- `/issues/[id]`: mit unterbrochener Verbindung speichern. Notiz und Seite bleiben, danach gelingt derselbe Klick.

Dazu bei 1280 px:

- `/gibt-es-nicht` antwortet mit 404, hat eine deutsche Überschrift und führt zu „Entdecken“. axe findet in beiden Themes nichts.
- `/messages/999999` zeigt den Hinweis und kein Eingabefeld.
- Ein Exemplar aus einem angenommenen Tausch entfernen: Die Rückfrage zeigt den deutschen Text zu `entry_reserved_by_trade`.

- [ ] **Step 3: Dokumentation anpassen**

- `requirements.md`: `UX-008`, `UX-009`, `UX-010` und `UX-013` nach dem Muster von `UX-004`.
- `uxdesign.md`: Aufbau und Ort von Meldungen, neue Farbvariablen, wann Toast und wann Meldung am Knopf.
- `components.json`, `screens.json`: `ActionMessage`, `PageNotice`, Fehlerseite.
- `architecture.md`: Weg eines Fehlers vom Code zur Meldung und die drei Wächter: Aufzählung im Vertrag, vollständige Übersetzung, keine rohen Texte in Komponenten.

- [ ] **Step 4: Browser nacheinander testen**

Run, einzeln: `npx playwright test --project=chromium`, `--project=firefox`, `--project=webkit`, `npm run test:e2e:mobile`, `npm run test:lighthouse`
Expected: PASS

- [ ] **Step 5: Übrige Prüfungen ausführen**

Run: `cargo fmt --check --all`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo test --locked --workspace`, `python scripts/openapi.py --check`, `python -m unittest discover -s scripts/tests -p "test_*.py"`; in `frontend/`: `npm run format:check`, `npm run lint`, `npm run check`, `npm run test:coverage`, `npm run build`
Expected: PASS. Unter Windows schlagen einige Skripttests schon auf `main` fehl; es dürfen keine neuen dazukommen.

- [ ] **Step 6: Von Hand prüfen**

In Chrome bei 375 × 812 und 1280 × 900, hell und dunkel: Meldungen auf allen vier Seiten, `/login` mit falschem Passwort, `/gibt-es-nicht`, Felder in `/collection` und `/trades/wanted/add`, ein fehlgeschlagener Import mit technischen Details.

- [ ] **Step 7: Commit** `Chore: Cover messages and error pages in browser tests and documentation`

## Abschluss

PR-Titel: `Fix: Make messages understandable, visible and readable`. Der Text nennt `Closes #197`, `Closes #198`, `Closes #199` und `Closes #207`, dazu: keine Migration, keine neue Einstellung, `code` steht jetzt in jeder Fehlerantwort und ist im Vertrag aufgezählt, elf neue eigene Codes.

Pushen und den PR öffnen erst nach Freigabe durch Holger, weil ein Merge nach Produktion deployt.

## Anhang: Texte je Code

Bitte beim Lesen auf den Ton achten. Codes mit * sind neu.

**Anmeldung und Konto**

| Code | Text |
|---|---|
| `SESSION_REQUIRED` | Deine Sitzung ist abgelaufen. Bitte melde dich erneut an. |
| `LOGIN_FAILED` * | E-Mail-Adresse oder Passwort stimmt nicht. |
| `PASSWORD_INCORRECT` * | Das Passwort stimmt nicht. |
| `EMAIL_NOT_VERIFIED` | Deine E-Mail-Adresse wurde noch nicht bestätigt. |
| `RECENT_AUTH_REQUIRED` | Bitte bestätige zuerst deine Anmeldung. |
| `REAUTH_METHOD_UNAVAILABLE` | Diese Anmeldeart gehört nicht zu deinem Konto. Bitte wähle eine andere. |
| `PASSWORD_RESET_TOKEN_INVALID` | Der Link ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte fordere einen neuen an. |
| `PRIVACY_POLICY_CHANGED` | wie in `passkeys/errors.ts` |
| `OAUTH_PROVIDER_DISABLED` | Diese Anmeldeart ist nicht eingerichtet. Bitte wähle eine andere. |
| `OAUTH_LINK_REQUIRED`, `OAUTH_LINK_CSRF_INVALID` | Die Verknüpfung ist abgelaufen. Bitte starte sie erneut. |
| `OAUTH_LINK_MISMATCH` | Bitte melde dich mit dem Konto an, das zu dieser E-Mail-Adresse gehört. |
| `OAUTH_LINK_CONFLICT` | Dieser Anbieter ist bereits mit einem Konto verknüpft. |
| `ACCOUNT_DELETION_PENDING` | Dein Konto ist zur Löschung vorgemerkt. Du kannst die Löschung noch widerrufen. |
| `ACCOUNT_DELETION_RECOVERY_REQUIRED` | Hier läuft keine Kontolöschung, die du widerrufen kannst. Bitte melde dich an. |
| `ACCOUNT_DELETION_CONFIRMATION_INVALID` | Der Bestätigungstext stimmt nicht. |
| `ACCOUNT_DELETION_STATE_INVALID` | Dein Konto lässt sich gerade nicht löschen. Bitte lade die Seite neu. |
| `ACCOUNT_DELETION_WINDOW_EXPIRED` | Die Frist für den Widerruf ist abgelaufen. |
| `ADMIN_REQUIRED` | Dieser Bereich ist nur für Admins. |
| `CROSS_ORIGIN_REQUEST_REJECTED` | LILLY hat die Anfrage aus Sicherheitsgründen abgelehnt. Bitte öffne LILLY über die offizielle Adresse. |
| `PASSKEY_…`, `PASSKEYS_UNAVAILABLE`, `LAST_SIGN_IN_METHOD`, `TWO_FACTOR_…` | wie in `passkeys/errors.ts` und `two-factor/errors.ts`; die Texte ziehen in die gemeinsame Liste um |

**Sammlung und Fotos**

| Code | Text |
|---|---|
| `entry_reserved_by_trade` | Dieses Exemplar gehört zu einem angenommenen Tausch. Schließe den Tausch zuerst ab oder brich ihn ab. |
| `collection_revision_conflict` | Dieses Exemplar wurde inzwischen an anderer Stelle geändert. Wähle unten rechts bei „Konflikt(e)“, welcher Stand gelten soll. |
| `collection_capacity_exceeded` | Von diesem Heft lassen sich keine weiteren Exemplare anlegen. |
| `copy_already_exists` * | Dieses Exemplar gibt es in deiner Sammlung schon. Bitte lade die Seite neu. |
| `edition_without_common_novel` | Diese Auflage enthält keinen Roman dieses Heftes. Bitte wähle eine andere. |
| `invalid_mutation_id`, `mutation_processing`, `mutation_id_reused` | Die Änderung konnte nicht übernommen werden. Bitte trage sie erneut ein. |
| `photo_unsupported` * | Dieses Bild kann LILLY nicht lesen. Bitte wähle ein unbeschädigtes JPEG-, PNG- oder WebP-Bild. |
| `photo_too_large` * | Dieses Foto ist zu groß. Bitte wähle ein kleineres. |
| `photo_limit_reached` * | Dieses Exemplar hat schon vier Fotos. Lösche zuerst eines davon. |
| `transfer_limit` | Das tägliche Limit für Datenübertragungen ist erreicht. Bitte versuche es in 24 Stunden erneut. |
| `unsupported_format` | Bitte wähle eine CSV- oder JSON-Datei. |
| übrige Codes für Import und Export der Sammlung | wie in `collection-transfer.ts` |

**Tausch und Community**

| Code | Text |
|---|---|
| `match_stale`, `match_items_changed` | Dieser Treffer ist nicht mehr aktuell. Bitte lade die Seite neu. |
| `open_trade_exists` | Zu diesem Treffer läuft bereits ein Tausch. |
| `trade_item_reserved` | Mindestens ein Heft gehört schon zu einem anderen angenommenen Tausch. |
| `trade_accept_forbidden` | Nur wer den Vorschlag erhalten hat, kann ihn annehmen. |
| `invalid_trade_transition` | Der Tausch hat sich inzwischen geändert. Bitte lade die Seite neu. |
| `trade_receipt_confirmed` | Der Erhalt wurde schon bestätigt. Der Tausch lässt sich nicht mehr abbrechen. |
| `trade_items_changed` | Mindestens ein vereinbartes Exemplar hat sich geändert. Bitte sprecht euch ab und beginnt einen neuen Tausch. |
| `trade_not_one_sided` | Dieser Tausch wartet nicht mehr auf eine Bestätigung. |
| `trade_closed` | Dieser Tausch ist beendet. Nachrichten sind nicht mehr möglich. |
| `trade_not_completed` | Bewerten kannst du erst nach dem Abschluss des Tauschs. |
| `trade_partner_deleted` | Dieses Konto gibt es nicht mehr. |
| `trade_rating_removed` | Diese Bewertung wurde von einem Admin entfernt und kann nicht erneut abgegeben werden. |
| `comment_key_reused` | Der Kommentar konnte nicht gespeichert werden. Bitte lade die Seite neu. |
| `own_comment` | Eigene Kommentare kannst du nicht melden. |
| `already_reported`, `report_closed`, `reported_content_gone` | wie in `reports.ts` |

**Admin**

| Code | Text |
|---|---|
| `import_in_progress` * | Für diese Serie läuft bereits ein Import. |
| `import_already_scheduled` * | Dieser Import ist bereits geplant. |
| `import_finished` * | Dieser Import ist bereits beendet. |
| `import_not_retryable` * | Dieser Import lässt sich nicht wiederholen. Bitte starte einen neuen. |
| `import_source_conflict` * | Quelle und Serie passen nicht zusammen. |
| `review_required` | Bitte prüfe den neuesten Import und gib die Serie dort frei. |
| `series_already_active`, `edition_already_active` | Die Serie (Auflage) ist bereits veröffentlicht. |
| `main_edition` | Die Hauptauflage wird zusammen mit ihrer Serie veröffentlicht und ausgeblendet. |
| `job_not_completed` | Der Import wurde nicht erfolgreich abgeschlossen. |
| `newer_import_exists` | Für diese Serie gibt es einen neueren Import. |
| `review_data_unavailable`, `review_incomplete` | Die Prüfdaten fehlen oder sind unvollständig. Bitte starte einen neuen Import. |
| `reference_contract_unavailable` | Für diese Quelle sind keine Referenzhefte hinterlegt. |
| `reference_check_failed` | Mindestens ein Referenzheft fehlt oder weicht ab. |
| `blocking_findings` | Der Import enthält Fehler, die eine Freigabe verhindern. |
| `warning_acknowledgement_required` | Bitte bestätige zuerst die Warnungen dieses Imports. |
| `FEEDBACK_UNAVAILABLE` | Das Feedback kann gerade nicht zugestellt werden. Bitte versuche es später erneut. |
| `FEEDBACK_NOT_RETRYABLE` | Diese Mail kann nicht erneut gesendet werden. |
