# Umsetzungsplan: „Anmelden und Registrieren“

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Ziel:** Wer LILLY zum ersten Mal oder nach längerer Zeit öffnet, meldet sich ohne verlorene Klicks an, sieht nur Anmeldearten, die es gibt, landet auf der gewünschten Seite und stimmt der richtigen Datenschutzversion zu.

**Architektur:** Die Formulare prüfen erst beim Absenden. Eine gemeinsame Komponente zeigt die eingerichteten Anmeldearten am Ende der Karte. Geschützte Seiten geben ihre Adresse als `return_to` an die Anmeldung weiter, bei Google und GitHub merkt sie sich der Browser-Tab. Die Datenschutzversion wird eine Konstante im Backend, das außerdem fehlende Betreiberangaben unter „Admin → Hinweise“ meldet.

**Technik:** Svelte 5 (Runes), SvelteKit 3.7, Vitest, Playwright, Rust/Axum, Python (Prüfskripte)

**Vorgabe:** die vier Issues und der Abschnitt [Entscheidungen](#entscheidungen)

| Issue | Inhalt | Aufgabe |
|---|---|---|
| [#192](https://github.com/McNamara84/lilly/issues/192) `NFR-OPS-005` | Impressum, Datenschutzversion, Passkeys in Produktion | 1, 2 |
| [#188](https://github.com/McNamara84/lilly/issues/188) `UX-004` | Fehlermeldungen verschlucken keine Klicks | 3 |
| [#218](https://github.com/McNamara84/lilly/issues/218) `BN-015` | Nicht eingerichtete Anmeldearten ausblenden | 4 |
| [#210](https://github.com/McNamara84/lilly/issues/210) `BN-013` | Nach der Anmeldung zur gewünschten Seite | 5, 6 |

## Entscheidungen

Mit Holger am 29.12.2026 abgestimmt:

1. **Umfang:** Die vier Issues kommen in einen PR.
2. **Fehlermeldungen:** Sie erscheinen erst beim Absenden und aktualisieren sich danach beim Tippen. Beim Verlassen eines Feldes passiert nichts.
3. **Anordnung:** „Passwort vergessen?“ und „Registrieren“ stehen direkt unter dem Knopf „Anmelden“, weitere Anmeldearten ganz unten. Erscheinen sie später, wächst die Karte nur nach unten.
4. **Datenschutzversion:** Sie steht fest im Code. `PRIVACY_POLICY_VERSION` entfällt. Ein alter Wert auf dem Server wird ignoriert und im Log genannt.

Beim Planen festgelegt, bitte beim Lesen prüfen:

5. **Fokus auf dem ersten Fehler:** Nach dem Absenden springt der Fokus in das erste fehlerhafte Feld. Sonst läge die Meldung der Registrierung auf dem Handy oberhalb des sichtbaren Bereichs.
6. **Registrieren ohne Zustimmung:** Heute passiert beim Absenden nichts, wenn nur die Zustimmung fehlt. Künftig erscheint „Bitte stimme der Datenschutzerklärung zu.“ Google und GitHub sind dafür nicht mehr gesperrt, sondern zeigen beim Klick dieselbe Meldung. Den bisherigen Hinweis per Tooltip sieht auf dem Handy niemand.
7. **Texte zu Passkeys:** Der Link heißt immer „Passwort vergessen?“. „Passkey verloren?“ steht beim Passkey-Knopf und erscheint nur mit ihm. `/forgot-password` erhält die Überschrift „Zugang wiederherstellen“.
8. **Karte oben statt mittig:** Eine senkrecht zentrierte Karte würde beim Wachsen nach oben rutschen. Sie beginnt deshalb in fester Höhe unter der Kopfzeile. „Neuigkeiten“ erscheint erst, wenn die Anmeldearten bekannt sind.
9. **Absichtliches Abmelden:** Danach führt die Anmeldung auf die Startseite. Nur eine abgelaufene Sitzung oder ein direkter Aufruf merkt sich die Seite.
10. **Registrierung:** Das Ziel bleibt erhalten, wenn jemand von der Anmeldung zur Registrierung wechselt und sich danach im selben Tab anmeldet. Der Link in der Bestätigungsmail kennt es nicht.
11. **Bereits angemeldet:** `/login` und `/register` leiten zum Ziel weiter, ohne Ziel auf die Startseite.
12. **Google und GitHub:** Das Ziel liegt im `sessionStorage` des Tabs, wie schon bei der erneuten Bestätigung der Anmeldung. Das erspart eine Migration.
13. **Hinweise für Admins:** „Admin → Hinweise“ meldet ein fehlendes Impressum, abgeschaltete Passkeys und eine wirkungslose Zeile `PRIVACY_POLICY_VERSION`. Alle drei zählen in der Navigation mit.

**Nicht enthalten:**

- Die Werte auf dem Server. Impressum und Passkeys trägt Holger ein, siehe [Abschluss](#abschluss).
- Erneute Zustimmung bestehender Mitglieder. Ihre Einträge behalten die damals gespeicherte Version.
- Englische Fehlermeldungen der API ([#197](https://github.com/McNamara84/lilly/issues/197)), Kontraste ([#198](https://github.com/McNamara84/lilly/issues/198)), das Schild „Synchronisiert“ ([#206](https://github.com/McNamara84/lilly/issues/206)), Passwort und E-Mail-Adresse ändern ([#211](https://github.com/McNamara84/lilly/issues/211)), neue Import-Adapter

## Global Constraints

- Branch `fix/sign-in` in einem eigenen Worktree, abgezweigt von `origin/main` bei `889f0b7`. Das Hauptverzeichnis steht noch auf dem gemergten Branch `fix/dashboard-stats-refresh`.
- Code, Kommentare und Commits auf Englisch; Oberfläche auf Deutsch.
- Commit-Titel beginnen mit `Feature:`, `Fix:`, `Refactor:` oder `Chore:`.
- Svelte 5 Runes und TypeScript, keine Stores und kein `$:`. API-Aufrufe nur über `src/lib/api/`.
- WCAG 2.1 AA in beiden Themes.
- Neuer und geänderter Code erreicht mindestens 80 % Testabdeckung. Sitzungen, OAuth, Passkeys und zweiter Faktor sind kritische Pfade.
- Keine Migration, keine neue Abhängigkeit, keine neue Einstellung.
- Der Text der Datenschutzerklärung ändert sich nicht, die Version bleibt `2027-01-01`.
- Bestehende Testids bleiben, sofern unten nichts anderes steht.
- Nach jeder API-Änderung `python scripts/openapi.py` ausführen und `docs/openapi.json` mit committen.
- Ein Merge nach `main` deployt nach Produktion.

**Tests vorbereiten:** Frontend-Befehle laufen in `frontend/`. Backend-Tests brauchen den Container und die drei Variablen aus [CONTRIBUTING.md](../CONTRIBUTING.md#development-environment). Ohne `DATABASE_URL` überspringen sie sich selbst und sind trotzdem grün. Die Browsertests passt erst Aufgabe 7 an; bis dahin schlagen einige fehl.

## Review Focus

1. **Zurück-Taste nach der Anmeldung:** Sie führt zur Seite vor der geschützten Seite, nicht in eine Schleife über `/login`. → Aufgaben 5 und 6
2. **Passwort zurückgesetzt, obwohl der Browser noch angemeldet war:** Die Erfolgsmeldung auf `/login?reset=true` bleibt stehen. → Aufgabe 6
3. **Google-Anmeldung auf einem Gerät, auf dem sich jemand vorher abgemeldet hat:** Die Weiterleitung zum Ziel wartet, bis die Sitzung bestätigt ist. Sonst gilt das Gerät weiter als abgemeldet. → Aufgabe 6
4. **Abmelden in einer Unterhaltung, dann meldet sich eine andere Person an:** Sie landet auf der Startseite. → Aufgabe 5
5. **Registrieren, während die Einstellungen nicht geladen sind:** LILLY lädt sie beim Absenden nach oder nennt den Fehler, statt nichts zu tun. → Aufgabe 3

## Dateien

| Datei | Aufgabe der Datei |
|---|---|
| `frontend/src/lib/utils/sign-in-return.ts` (neu) | Zieladresse prüfen, weitergeben und merken |
| `frontend/src/lib/utils/form-errors.ts` (neu) | Fokus auf das erste fehlerhafte Feld |
| `frontend/src/lib/components/auth/SignInMethods.svelte` (neu) | Passkey, Google und GitHub für Anmeldung und Registrierung |
| `scripts/tests/test_privacy_policy.py` (neu) | Datenschutztext und Version gehören zusammen |
| `frontend/src/routes/login/+page.svelte`, `register/+page.svelte` | Prüfung, Anordnung, Rückkehr |
| `frontend/src/routes/forgot-password/+page.svelte`, `reset-password/+page.svelte`, `recover-account/+page.svelte` | Prüfung und Texte zu Passkeys |
| `frontend/src/routes/imprint/+page.svelte`, `admin/warnings/+page.svelte` | Neutrale Meldung, Hinweise zur Einrichtung |
| 15 Seiten mit `goto(resolve('login'))` | Rückkehr über `requireSignIn()` |
| `frontend/src/routes/+layout.svelte` | Abmelden ohne Ziel |
| `backend/src/config.rs`, `main.rs`, `models/admin_warning.rs`, `routes/mod.rs`, `routes/admin.rs` | Konstante, Hinweise zur Einrichtung |
| Compose-Dateien, `.env`-Vorlagen, `configure-environment.py`, `collection_performance.py` | Alte Einstellung entfernen, Impressum ans Backend geben |

---

### Task 1: Datenschutzversion fest im Code

**Files:**
- Create: `scripts/tests/test_privacy_policy.py`
- Modify: `backend/src/config.rs`, `backend/src/main.rs`, `docker-compose.yml`, `docker-compose.performance.yml`, `.env.example`, `deploy/.env.production.example`, `deploy/docker-compose.production.yml`, `deploy/scripts/configure-environment.py`, `scripts/collection_performance.py`, `README.md`, `docs/server-deployment.md`, `CONTRIBUTING.md`
- Test: `backend/src/config.rs`, `backend/src/services/email.rs` (baut `AppConfig` von Hand), `scripts/tests/test_configure_environment.py`, `scripts/tests/test_collection_performance.py`

**Interfaces:**
- Produces in `backend/src/config.rs`:

```rust
/// Belongs to the text in `frontend/src/routes/privacy/+page.svelte`. Raise it with every change
/// that members have to agree to; `scripts/tests/test_privacy_policy.py` watches the text.
pub const PRIVACY_POLICY_VERSION: &str = "2027-01-01";
```

- `AppConfig.privacy_policy_version` entfällt. `AppStateInner.privacy_policy_version: String` bleibt, damit Tests eigene Versionen setzen können; `main.rs` füllt es aus der Konstante.

- [ ] **Step 1: Fehlschlagende Tests schreiben**

`test_privacy_policy.py`:

```python
REVIEWED = ("2027-01-01", "<SHA-256 des heutigen Textes>")

def test_a_changed_text_needs_a_decision_about_the_version(self):
    self.assertEqual((current_version(), text_hash()), REVIEWED, MESSAGE)
```

- `current_version()` liest die Konstante per regulärem Ausdruck aus `config.rs`.
- `text_hash()` nimmt alles nach `</svelte:head>`, entfernt die Tags, fasst Leerraum zusammen und bildet SHA-256. Reine Formatierung ändert den Wert so nicht.
- `MESSAGE` sagt, was zu tun ist: bei inhaltlichen Änderungen Version und Prüfwert anpassen, bei Tippfehlern nur den Prüfwert.

Dazu:

- `test_configure_environment.py`: `PRIVACY_POLICY_VERSION` steht nicht in der erzeugten Datei.
- `test_collection_performance.py`: `seed` fragt zuerst `/api/v1/auth/options` ab und registriert mit der Version aus der Antwort.
- `config.rs`: Die Prüfungen von `privacy_policy_version` in den beiden vorhandenen Tests und der Test `empty_policy_version_fails_configuration` entfallen. Eine leere Variable darf den Start nicht mehr verhindern.

- [ ] **Step 2: Tests ausführen**

Run: `python -m unittest scripts.tests.test_privacy_policy scripts.tests.test_configure_environment scripts.tests.test_collection_performance`
Expected: FAIL, die Konstante fehlt. `test_configure_environment` läuft nur unter Linux und überspringt sich unter Windows; dort prüft ihn erst die CI.

- [ ] **Step 3: Umsetzen**

- Die Variable aus beiden `.env`-Vorlagen, `docker-compose.yml`, `docker-compose.performance.yml` und `configure-environment.py` entfernen.
- In `docker-compose.production.yml` bleibt `PRIVACY_POLICY_VERSION: ${PRIVACY_POLICY_VERSION:-}` mit einem Kommentar: Der Wert hat keine Wirkung und wird nur durchgereicht, damit das Backend eine alte Zeile melden kann (Aufgabe 2).
- `README.md`, `server-deployment.md`: Die Version gehört zum Release, Betreiber setzen nichts mehr. `CONTRIBUTING.md` beschreibt unter „Security and privacy“, wie Text, Version und Prüfwert zusammen geändert werden.

- [ ] **Step 4: Tests ausführen**

Run: wie Step 2, dazu `cargo test --locked -p lilly-backend config::`
Expected: PASS

- [ ] **Step 5: Commit** `Fix: Keep the privacy policy version together with its text`

---

### Task 2: Hinweise zur Einrichtung und neutrales Impressum

**Files:**
- Modify: `backend/src/models/admin_warning.rs`, `backend/src/config.rs`, `backend/src/main.rs`, `backend/src/routes/mod.rs`, `backend/src/routes/admin.rs`, `docker-compose.yml`, `deploy/docker-compose.production.yml`, `frontend/src/lib/api/admin.ts`, `frontend/src/lib/stores/admin-warnings.svelte.ts`, `frontend/src/routes/admin/warnings/+page.svelte`, `frontend/src/routes/imprint/+page.svelte`, `docs/openapi.json`
- Test: `backend/src/config.rs`, `backend/src/services/feedback_tests.rs`, `frontend/tests/admin-warnings-page.test.ts`, `frontend/tests/imprint.test.ts`

**Interfaces:**
- Produces:

```rust
/// Something the operator should complete in the configuration of this installation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = admin::SetupWarning)]
pub enum SetupWarning { ImprintMissing, PasskeysDisabled, PrivacyVersionIgnored }
```

- `AdminWarnings.setup`, `AppConfig.setup_warnings` und `AppStateInner.setup_warnings`, jeweils `Vec<SetupWarning>` in der Reihenfolge der Varianten. Alle Tests, die `AppStateInner` von Hand bauen, erhalten `setup_warnings: Vec::new()`.
- Frontend: `AdminWarnings.setup: ('imprint_missing' | 'passkeys_disabled' | 'privacy_version_ignored')[]`

- [ ] **Step 1: Fehlschlagende Backend-Tests schreiben**

| Umgebung, sonst vollständig | `setup_warnings` |
|---|---|
| Impressum und Passkeys gesetzt | leer |
| `IMPRINT_OPERATOR_NAME`, `IMPRINT_ADDRESS` oder `IMPRINT_EMAIL` fehlt oder ist leer | `ImprintMissing` |
| `IMPRINT_ADDRESS` ist ` \| ` | `ImprintMissing`, wie in `readImprintConfig` |
| `APP_BASE_URL=https://…` ohne `WEBAUTHN_*` | `PasskeysDisabled` |
| `PRIVACY_POLICY_VERSION` ist `2026-03-06` oder `2027-01-01` | `PrivacyVersionIgnored`, denn auch der gleiche Wert veraltet |
| `PRIVACY_POLICY_VERSION` ist leer | leer |

In `feedback_tests.rs`: Die Antwort für Admins enthält `setup`; Mitglieder erhalten weiterhin 403.

- [ ] **Step 2: Fehlschlagende Frontend-Tests schreiben**

- Je Code steht ein `setup-warning` im Abschnitt „Einrichtung“ und nennt die zu setzenden oder zu entfernenden Variablen. `warnings.count` zählt sie mit; ohne sie bleibt `empty-state`.
- `/imprint` ohne Angaben zeigt „Für diese Installation ist noch kein Impressum hinterlegt.“ Der Text der Seite enthält kein `IMPRINT_`.

- [ ] **Step 3: Tests ausführen**

Run: `cargo test --locked -p lilly-backend config::`, `cargo test --locked -p lilly-backend feedback_tests`; `npx vitest run tests/admin-warnings-page.test.ts tests/imprint.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- `from_lookup` sammelt die Hinweise und schreibt je einen Eintrag mit `tracing::warn!`, der die Variablen nennt. Die vorhandene Meldung zu Passkeys bleibt der einzige Eintrag dafür.
- Beide Compose-Dateien geben die drei Pflichtangaben des Impressums auch an das Backend. Es prüft nur, ob sie vorhanden sind, und gibt sie nirgends aus.
- „Einrichtung“ steht als erster Abschnitt auf der Seite. Texte: „Das Impressum fehlt. …“, „Passkeys sind abgeschaltet. …“, „`PRIVACY_POLICY_VERSION` hat keine Wirkung mehr. …“, jeweils mit den Variablen und dem Hinweis, danach neu zu deployen.
- `python scripts/openapi.py`

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3, dazu `cargo test --locked -p lilly-backend openapi`, `npx vitest run tests/admin-layout.test.ts`
Expected: PASS

- [ ] **Step 6: Commit** `Feature: Tell administrators about missing operator settings`

---

### Task 3: Erst beim Absenden prüfen

**Files:**
- Create: `frontend/src/lib/utils/form-errors.ts`
- Modify: `frontend/src/routes/login/+page.svelte`, `register/+page.svelte`, `forgot-password/+page.svelte`, `reset-password/+page.svelte`
- Test: `frontend/tests/form-errors.test.ts`, `login-page.test.ts`, `register-page.test.ts`, `forgot-password-page.test.ts`, `reset-password-page.test.ts`

**Interfaces:**
- Produces: `focusFirstInvalid(form: HTMLFormElement | undefined): Promise<void>`, wartet mit `tick()` und fokussiert das erste `[aria-invalid="true"]` im Formular

- [ ] **Step 1: Fehlschlagende Tests schreiben**

Auf allen vier Seiten, die bisherigen Tests „on blur“ entsprechend umgestellt:

- Jedes Feld leer und mit falschem Inhalt verlassen: keine Meldung, kein `aria-invalid`.
- Danach absenden: Alle Meldungen erscheinen, der Fokus liegt im ersten fehlerhaften Feld, die API wird nicht aufgerufen.
- Beim Tippen eines gültigen Werts verschwindet die Meldung sofort.

Nur Registrierung:

```ts
it('asks for the consent instead of doing nothing', async () => {
	await fillValidForm(); // everything except the consent
	await userEvent.click(screen.getByTestId('submit-button'));
	expect(screen.getByText('Bitte stimme der Datenschutzerklärung zu.')).toBeInTheDocument();
	expect(screen.getByTestId('privacy-consent-checkbox')).toHaveFocus();
	expect(register).not.toHaveBeenCalled();
});
```

- Scheitert `fetchAuthOptions` beim Laden der Seite, erscheint anders als heute zunächst keine Meldung, denn sie würde das Formular nach unten schieben. Absenden lädt die Einstellungen erneut und registriert mit der erhaltenen Version. Scheitert auch das, steht „Registrierungsoptionen konnten nicht geladen werden. Bitte versuche es erneut.“ in `register-error`.
- Lehnt der Server Felder ab (`fields`), liegt der Fokus auf dem ersten davon.

- [ ] **Step 2: Tests ausführen**

Run: `npx vitest run tests/form-errors.test.ts tests/login-page.test.ts tests/register-page.test.ts tests/forgot-password-page.test.ts tests/reset-password-page.test.ts`
Expected: FAIL

- [ ] **Step 3: Umsetzen**

- Alle `onblur` entfallen. Die Merker heißen danach `…Checked` statt `…Touched` und bleiben je Feld getrennt, weil die Registrierung mit Passkey die Passwortfelder nicht prüft.
- Absenden, Passkey und Serverfehler nutzen in der Registrierung dieselbe Meldung zur Zustimmung und `focusFirstInvalid`.
- Der Satz heißt „Ich stimme der Datenschutzerklärung zu.“ Darunter steht „Version 2027-01-01“ in einer eigenen Zeile, deren Höhe von Anfang an reserviert ist. Heute steht die Version im Satz, der umbricht, sobald sie geladen ist, und dann den Knopf verschiebt.

`/profile` prüft schon heute erst beim Speichern, `/recover-account` erst beim Absenden. Beide bleiben unverändert.

- [ ] **Step 4: Tests ausführen**

Run: wie Step 2
Expected: PASS

- [ ] **Step 5: Commit** `Fix: Validate the sign-in forms only when they are sent`

---

### Task 4: Nur eingerichtete Anmeldearten zeigen

**Files:**
- Create: `frontend/src/lib/components/auth/SignInMethods.svelte`
- Modify: `login/+page.svelte`, `register/+page.svelte`, `forgot-password/+page.svelte`, `recover-account/+page.svelte` (alle in `frontend/src/routes/`)
- Test: `frontend/tests/sign-in-methods.test.ts`, `login-page.test.ts`, `login-query-params.test.ts`, `register-page.test.ts`, `forgot-password-page.test.ts`, `recover-account-page.test.ts`, `offline-unavailable.test.ts`

**Interfaces:**
- Produces:

```ts
interface Props {
	/** Nothing is shown until the options are known or if no method is configured. */
	options: AuthOptionsResponse | null;
	action: 'login' | 'register';
	/** The page is not ready, offline or sending its form. */
	disabled: boolean;
	busy: 'passkey' | OAuthProvider | null;
	onpasskey: () => void;
	onoauth: (provider: OAuthProvider) => void;
	/** Shown above the passkey button. */
	passkeyNote?: string;
}
```

- Testids: neu `sign-in-methods` und `passkey-lost-link`; `passkey-login`, `passkey-register`, `passkey-hint`, `passkey-unsupported`, `oauth-google`, `oauth-github` bleiben

- [ ] **Step 1: Fehlschlagende Tests für die Komponente schreiben**

| `options` | Sichtbar |
|---|---|
| `null` | nichts, auch nicht „oder weiter mit“ |
| nichts eingerichtet | nichts |
| nur Google | Trennlinie und Google über die ganze Breite, kein GitHub, kein Passkey |
| nur Passkeys | Trennlinie und Passkey, kein Google, kein GitHub |
| alles | alle drei |

- `disabled` und `busy` sperren alle Knöpfe, der laufende zeigt „Weiterleitung …“ oder „Warte auf Passkey …“.
- „Passkey verloren?“ führt zu `/forgot-password` und steht nur bei `action="login"`.
- Ohne Unterstützung im Browser bleibt der Passkey-Knopf gesperrt und erklärt den Grund, wie bisher.

- [ ] **Step 2: Fehlschlagende Tests für die Seiten schreiben**

- Anmeldung: Im DOM folgen auf das Formular `forgot-password-link` („Passwort vergessen?“), „Registrieren“, dann `sign-in-methods`. Registrierung: „Anmelden“ vor `sign-in-methods`.
- Scheitert `fetchAuthOptions`, meldet das Formular trotzdem an, und „Neuigkeiten“ erscheint. Vor der Antwort fehlt „Neuigkeiten“.
- Ohne Passkeys kommt das Wort „Passkey“ in `/login`, `/register` und `/forgot-password` außerhalb der „Neuigkeiten“ nicht vor, auch nicht bei `?reset=true`.
- `?reset=true` mit Passkeys: `passkeyNote` sagt „Deine Passkeys gelten weiter. Prüfe sie nach der Anmeldung im Profil unter „Anmeldung und Sicherheit“.“
- Registrierung: Google ohne Zustimmung ruft `startOAuth` nicht auf und zeigt die Meldung aus Aufgabe 3 mit Fokus auf dem Kontrollkästchen.
- `/recover-account`: Bis die Antwort da ist, steht „Wird geladen …“ statt der Aktionen. Ohne Passkeys heißt der Text „Wähle ein neues Passwort. Danach meldest du dich auf allen Geräten neu an.“ Scheitert die Abfrage, erscheinen beide Wege wie bisher.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/sign-in-methods.test.ts tests/login-page.test.ts tests/login-query-params.test.ts tests/register-page.test.ts tests/forgot-password-page.test.ts tests/recover-account-page.test.ts tests/offline-unavailable.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Die Symbole von Google und GitHub ziehen aus beiden Seiten in die Komponente. Alle `title`-Tooltips entfallen.
- Auf `/login`, `/register`, `/forgot-password` und `/recover-account` beginnt die Karte oben (`items-start` statt mittig) mit Abstand zur Kopfzeile.
- `/forgot-password`: Der Satz zum neuen Passkey steht unter dem Formular und nur mit Passkeys.
- Auf `/recover-account` bleibt „Alle bisherigen Passkeys entfernen“ immer stehen. Alte Passkeys würden sonst wieder gelten, sobald der Betreiber sie einschaltet.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS, nachdem Tests auf gesperrte Google- und GitHub-Knöpfe jetzt deren Fehlen prüfen

- [ ] **Step 6: Commit** `Fix: Show only sign-in methods that are configured`

---

### Task 5: Geschützte Seiten merken sich ihre Adresse

**Files:**
- Create: `frontend/src/lib/utils/sign-in-return.ts`
- Modify in `frontend/src/`: `routes/+layout.svelte`, `routes/+page.svelte`, `routes/account/data-export/+page.svelte`, `routes/account/security/+page.svelte`, `routes/admin/+layout.svelte`, `routes/collection/+page.svelte`, `routes/collection/add/+page.svelte`, `routes/collection/import/+page.svelte`, `routes/messages/+page.svelte`, `routes/messages/[id]/+page.svelte`, `routes/profile/+page.svelte`, `routes/trades/+page.svelte`, `routes/trades/[id]/+page.svelte`, `routes/trades/offers/+page.svelte`, `routes/trades/wanted/+page.svelte`, `routes/trades/wanted/add/+page.svelte`, `lib/components/community/NovelComments.svelte`
- Test: `frontend/tests/sign-in-return.test.ts`, `novel-reviews.test.ts`, `layout.test.ts` und die Tests der genannten Seiten

**Interfaces:**
- Produces:

```ts
/** A path within LILLY with its query, or null for anything else and for the sign-in pages. */
export function safeReturnPath(value: string | null): string | null;
/** Address of the page, with `return_to` unless the target is missing or the start page. */
export function withReturnPath(page: 'login' | 'register', target: string | null): string;
/** Leave a protected page for the sign-in, which leads back to the current address. */
export function requireSignIn(): void;
/** Google and GitHub lose the query, so this tab remembers the target. `null` forgets an older one. */
export function rememberOAuthReturn(target: string | null): void;
/** Read the remembered target once. */
export function takeOAuthReturn(): string | null;
```

- [ ] **Step 1: Fehlschlagende Tests für die Adressen schreiben**

| `safeReturnPath` von | Ergebnis |
|---|---|
| `/collection/add?series=maddrax` | unverändert |
| `/collection?q=a%26b` | unverändert |
| `/trades/5#top` | `/trades/5` |
| `null`, leer, `collection` | `null` |
| `https://evil.example`, `//evil.example`, `/\evil.example`, `/<Tab>/evil.example` | `null` |
| `/.//evil.example` | `null` |
| `javascript:alert(1)` | `null` |
| `/login?return_to=/trades`, `/register` | `null` |
| `/api/v1/auth/me`, `/media/x` | `null` |

`/.//evil.example` besteht eine reine Prüfung der Herkunft: `new URL()` macht daraus den Pfad `//evil.example`. Deshalb auch das Ergebnis prüfen.

- `withReturnPath('login', '/collection?q=a&sort=title')` ergibt `/login?return_to=%2Fcollection%3Fq%3Da%26sort%3Dtitle`; mit `null`, `/`, `/?oauth=success` und einem unerlaubten Ziel `/login`.
- `requireSignIn()` auf `/collection/add?series=maddrax` ruft `goto` mit der passenden Adresse und `{ replace: true }` auf.
- `takeOAuthReturn()` liefert den Wert einmal und prüft ihn erneut mit `safeReturnPath`. `rememberOAuthReturn(null)` löscht ihn. `rememberOAuthReturn('/oauth/link')` lässt ein älteres Ziel stehen, weil die Verknüpfung nur ein Zwischenschritt ist.

- [ ] **Step 2: Fehlschlagende Tests für die Seiten schreiben**

- Die vorhandenen Tests „ohne Anmeldung“ erwarten `/login` mit `{ replace: true }`. Für `/collection/add?series=maddrax`, `/trades/5` und `/admin/warnings` prüft je ein Test `return_to`.
- `NovelComments` verlinkt als Besucher auf `/login?return_to=%2Fissues%2F42`.
- `layout.test.ts`, `dashboard-page.test.ts`: „Abmelden“ endet mit `goto('/login', { replace: true })`, ohne Ziel.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/sign-in-return.test.ts tests/novel-reviews.test.ts tests/layout.test.ts tests/dashboard-page.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- `requireSignIn` liest `window.location`, nicht `page.url`. In einem Effekt wäre `page.url` eine Abhängigkeit, und der Effekt liefe beim Wechsel zu `/login` noch einmal.
- `replace` ersetzt die geschützte Seite im Verlauf. Sonst führt „Zurück“ von der Anmeldung sofort wieder zur Anmeldung.
- In den 15 Seiten nur den Aufruf ersetzen, die Bedingungen bleiben. `routes/+page.ts` bleibt unverändert.
- Beim Abmelden leitet die geschützte Seite sofort mit Ziel um, noch bevor der Server geantwortet hat. `handleLogout` in Layout und Dashboard ersetzt diesen Eintrag deshalb mit `{ replace: true }`. Sonst führt „Zurück“ zu einer Anmeldung mit dem Ziel des vorigen Mitglieds.
- `NovelComments` nutzt `pathname` und `search` von `page.url`; `hash` ist beim Rendern auf dem Server nicht erlaubt.

- [ ] **Step 5: Tests ausführen**

Run: `npm run test`
Expected: PASS

- [ ] **Step 6: Commit** `Feature: Remember the requested page when a sign-in is needed`

---

### Task 6: Nach der Anmeldung zurückkehren

**Files:**
- Modify in `frontend/src/routes/`: `login/+page.svelte`, `register/+page.svelte`, `+page.svelte`, `oauth/link/+page.svelte`
- Test: `frontend/tests/login-page.test.ts`, `login-query-params.test.ts`, `register-page.test.ts`, `dashboard-page.test.ts`, `oauth-link-page.test.ts`, `offline-unavailable.test.ts`

**Interfaces:**
- Consumes: alles aus `sign-in-return.ts` (Aufgabe 5), `getAuthState()` aus `auth.svelte.ts`. Die Mocks des Auth-Stores in den Tests beider Seiten brauchen dafür `getAuthState`.

- [ ] **Step 1: Fehlschlagende Tests für die Anmeldung schreiben**

- Mit `return_to=/trades/5` führen Passwort, Code des zweiten Faktors, Passkey-Knopf und Passkey-Autofill jeweils zu `goto('/trades/5', { replace: true })`, und zwar genau einmal. Ohne oder mit unerlaubtem Ziel zu `/`.
- Ein Konto in Löschung führt weiterhin zu `/account/deletion`.
- Google ruft `rememberOAuthReturn('/trades/5')` auf, bevor die Seite verlassen wird, ohne Ziel `rememberOAuthReturn(null)`.
- `/login?oauth_error=OAUTH_PROVIDER_DENIED` und `/register?oauth_error=…` übernehmen das gemerkte Ziel für den nächsten Versuch.
- „Registrieren“ und auf der anderen Seite „Anmelden“ geben `return_to` weiter. Nach der Registrierung folgt `/login?registered=true&return_to=%2Ftrades%2F5`.

- [ ] **Step 2: Fehlschlagende Tests für bereits Angemeldete schreiben**

- `/login` und `/register` leiten mit `replace` zum Ziel oder zu `/`, sobald `auth.isLoading` falsch ist. Vorher passiert nichts.
- `/login?reset=true` und `?recovered=true` leiten nicht um. Der Server hat dabei alle Sitzungen beendet, der Tab weiß es nur noch nicht.

```ts
it('waits for the confirmed session before it returns from Google', async () => {
	const { goto } = await import('$app/navigation');
	history.replaceState({}, '', '/?oauth=success');
	rememberOAuthReturn('/trades/5');
	const session = new SvelteMap([['loading', true]]);
	mockGetAuthState.mockReturnValue({
		user: { id: 1, display_name: 'Collector' },
		get isLoading() {
			return session.get('loading');
		},
		get isAuthenticated() {
			return !session.get('loading');
		}
	});
	render(DashboardPage);
	await tick();
	expect(goto).not.toHaveBeenCalled();
	session.set('loading', false);
	await waitFor(() => expect(goto).toHaveBeenCalledWith('/trades/5', { replace: true }));
});
```

- Dashboard: `?oauth=registered` verhält sich ebenso. Ohne diese Angabe bleibt ein gemerktes Ziel unbeachtet.
- `/oauth/link`: Nach dem Verknüpfen folgt das gemerkte Ziel, ohne Ziel `/profile`.

- [ ] **Step 3: Tests ausführen**

Run: `npx vitest run tests/login-page.test.ts tests/login-query-params.test.ts tests/register-page.test.ts tests/dashboard-page.test.ts tests/oauth-link-page.test.ts tests/offline-unavailable.test.ts`
Expected: FAIL

- [ ] **Step 4: Umsetzen**

- Die Umleitung für Angemeldete ist ein Effekt. `completeSignIn` setzt vor `initAuth(true)` einen Merker, damit nicht beide navigieren.
- Das Dashboard wartet auf `auth.isLoading`, weil `initAuth` das `oauth` in der Adresse braucht, um ein abgemeldetes Gerät wieder freizugeben.
- Die Sonderbehandlung von `/oauth/link` in `completeSignIn` entfällt, `safeReturnPath` erlaubt die Adresse.
- Das Backend bleibt unverändert: Es leitet weiter auf `/?oauth=success`, `/?oauth=registered` oder `/oauth/link`.

- [ ] **Step 5: Tests ausführen**

Run: wie Step 3
Expected: PASS

- [ ] **Step 6: Commit** `Feature: Return to the requested page after signing in`

---

### Task 7: Browsertests, Dokumentation und Abnahme

**Files:**
- Create: `frontend/e2e/sign-in.spec.ts`
- Modify in `frontend/e2e/`: `login.spec.ts`, `login-a11y.spec.ts`, `register.spec.ts`, `register-a11y.spec.ts`, `passkeys.spec.ts`, `two-factor.spec.ts`, `session-renewal.spec.ts`
- Modify in `docs/`: `requirements.md`, `uxdesign.md`, `screens.json`, `components.json`, `architecture.md`, `api.md`, `server-deployment.md`, `privacy-data-inventory.md`

- [ ] **Step 1: Vorhandene Browsertests anpassen**

- Meldungen erst nach dem Absenden erwarten. Google und GitHub fehlen im Teststack, statt gesperrt zu sein.
- `session-renewal.spec.ts`: Die beendete Sitzung führt zu `/login?return_to=%2Fcollection`.

- [ ] **Step 2: Klicktests schreiben** (`sign-in.spec.ts`)

- Für `/login`, `/register`, `/forgot-password` und `/reset-password`: jedes Feld einmal leer und einmal mit falschem Inhalt fokussieren, dann jeden Link, jedes Kontrollkästchen und jeden Knopf mit getrenntem `mouse.down()` und `mouse.up()` bedienen. Jedes Mal wirkt der erste Klick.
- Im Projekt `mobile-chrome` dieselben Ziele mit `tap()`.

- [ ] **Step 3: Test für die Anordnung schreiben**

`/api/v1/auth/options` anhalten, die Position aller Felder, Links und Knöpfe messen, mit Passkeys, Google und GitHub antworten, erneut messen. Bei 320, 375 und 1280 px Breite verschiebt sich auf `/login`, `/register` und `/forgot-password` nichts. Mit allen Anmeldearten findet axe in beiden Themes nichts Neues.

- [ ] **Step 4: Tests für die Rückkehr schreiben**

- Ohne Anmeldung `/collection/add?series=maddrax` öffnen und anmelden: Die Adresse stimmt samt Parameter. Zurück führt nicht zu `/login`.
- Dasselbe mit zweitem Faktor (`two-factor.spec.ts`) und Passkey (`passkeys.spec.ts`).
- `/login?return_to=//evil.example` führt nach der Anmeldung zu `/`.
- Als Besucher auf einer Heftseite „Melde dich an“ wählen: Nach der Anmeldung ist dasselbe Heft offen.
- Angemeldet `/login` und `/register` öffnen: jeweils die Startseite.
- Auf `/collection` abmelden: Die Adresse ist genau `/login`. Auch nach „Zurück“ gibt es kein `return_to`.
- `/imprint` enthält kein `IMPRINT_`; `/admin/warnings` zeigt das fehlende Impressum des Teststacks.

Google und GitHub gibt es im Teststack nicht. Ihre Rückkehr decken die Tests aus Aufgabe 6 und die vorhandenen Tests in `oauth.rs` ab.

- [ ] **Step 5: Dokumentation anpassen**

- `requirements.md`: UX-004, BN-013, BN-015 und NFR-OPS-005 bei den verwandten Anforderungen ergänzen.
- `uxdesign.md`, `screens.json`, `components.json`: neue Reihenfolge, Prüfung beim Absenden, `SignInMethods`, Abschnitt „Einrichtung“.
- `architecture.md`: Rückkehr nach der Anmeldung, erlaubte Adressen, `sessionStorage` bei Google und GitHub, Feld `setup`. `api.md`: `GET /admin/warnings`.
- `server-deployment.md`: alte Zeile entfernen, drei neue Zeilen in der Fehlertabelle, Verhalten ohne Impressum.
- `privacy-data-inventory.md`: Der Tab merkt sich bis zur Rückkehr von Google oder GitHub die aufgerufene Adresse.

- [ ] **Step 6: E2E-Stack auf freien Ports starten und Browser nacheinander testen**

Auf Holgers Rechner belegt Herd Port 80. Eine Override-Datei in `.tmp/` legt Caddy und Mailpit auf freie Ports (`ports: !override`) und setzt `APP_BASE_URL`. Dazu `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL` und `MAILPIT_API_URL` setzen.

Run, einzeln: `npx playwright test --project=chromium`, `--project=firefox`, `--project=webkit`, `npm run test:e2e:mobile`, `npm run test:lighthouse`
Expected: PASS

- [ ] **Step 7: Übrige Prüfungen ausführen**

Run: `cargo fmt --check --all`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo test --locked --workspace`, `python scripts/openapi.py --check`, `python -m unittest discover -s scripts/tests -p "test_*.py"`; in `frontend/`: `npm run format:check`, `npm run lint`, `npm run check`, `npm run test:coverage`, `npm run build`
Expected: PASS. Unter Windows schlagen einige Skripttests schon auf `main` fehl; es dürfen keine neuen dazukommen.

- [ ] **Step 8: Von Hand prüfen**

In Chrome bei 375 × 812 und 1280 × 900, hell und dunkel: `/login` und `/register` ohne weitere Anmeldearten wie auf dem Server und mit Passkeys, Fehlermeldungen nach dem Absenden, `/admin/warnings` mit allen drei Hinweisen.

- [ ] **Step 9: Commit** `Chore: Cover sign-in and registration in browser tests and documentation`

## Abschluss

PR-Titel: `Fix: Make signing in and registering reliable`. Der Text nennt `Closes #188`, `Closes #210` und `Closes #218`, dazu: keine Migration, keine neue Einstellung, `PRIVACY_POLICY_VERSION` entfällt, `GET /api/v1/admin/warnings` erhält das Feld `setup`.

Issue 192 steht dort nur als `Refs #192`. Die Datenschutzversion stimmt nach dem Deployment von selbst. Offen bleiben Angaben, die nur Holger machen kann, in `/opt/lilly/shared/.env.production`:

1. `IMPRINT_OPERATOR_NAME`, `IMPRINT_ADDRESS` und `IMPRINT_EMAIL` eintragen, bei Bedarf auch die freiwilligen Angaben.
2. `WEBAUTHN_RP_ID=lilly.maddrax-fanclub.de` und `WEBAUTHN_ALLOWED_ORIGINS=https://lilly.maddrax-fanclub.de` eintragen. Die RP-ID danach nicht mehr ändern, sonst gelten registrierte Passkeys nicht mehr.
3. Die Zeile `PRIVACY_POLICY_VERSION` löschen.
4. Neu deployen. „Admin → Hinweise“ zeigt dann nichts mehr unter „Einrichtung“. Mit einem Testkonto einen Passkey anlegen und damit anmelden, danach Issue 192 schließen.

Pushen und den PR öffnen erst nach Freigabe durch Holger, weil ein Merge nach Produktion deployt.
