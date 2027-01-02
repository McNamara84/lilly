# Gemeinsame REST-API

Die PWA und andere Clients verwenden dieselbe API unter `/api/v1`. Der verbindliche,
maschinenlesbare Vertrag steht in [openapi.json](openapi.json) (OpenAPI 3.1). Er beschreibt
die implementierten Operationen für Anmeldung/OAuth, Kontolöschung, Serien und Hefte,
Sammlung und Offline-Abgleich, Profile und Medien, Tausch, Nachrichten,
Benachrichtigungen, öffentliche Community-Ansichten, Feedback sowie administrative Importe,
Freigaben und Hinweise.
Zusätzlich umfasst er Sammlungsimport/-export und persönliche ZIP-Datenauskünfte.

## Sammlung übertragen und persönliche Auskunft

`GET /me/collection/export?format=csv|json` liefert die vollständige eigene Sammlung
als Download. `GET /me/collection/import/template?format=csv|json` liefert eine Vorlage.
Beide Dateien entsprechen dem [Übertragungsvertrag](collection-transfer-format.md).

`POST /me/collection/imports/preview?format=csv|json` erwartet genau das Multipart-Feld
`file` und antwortet mit `201` und dem eigenen Vorschauauftrag. Die Vorschau ist
30 Minuten gültig und verändert keine Sammlungseinträge. Nach ausdrücklicher
Bestätigung über `POST /me/collection/imports/{id}/commit` (`202`) verarbeitet der
Worker ausschließlich neue gültige Exemplare. Wiederholte Bestätigungen sind
idempotent. `GET /me/collection/imports/{id}?page=1` liefert Zähler und jeweils bis
zu 100 Zeilenergebnisse. Die Antwort enthält auch das gespeicherte Dateiformat.

`POST /me/data-exports` reiht die vollständige eigene Auskunft ein (`202`).
`GET /me/data-exports?page=1` liefert bis zu 20 eigene Aufträge, der Detailpfad
`GET /me/data-exports/{id}` Status und Frist. Der geschützte Download erfolgt über
`GET /me/data-exports/{id}/download`. Anforderung und Download verlangen eine
höchstens zehn Minuten alte Authentifizierung (Passwort, OAuth oder Passkey); der Optionspfad
`GET /me/reauthentication/options` benennt die verfügbaren Verfahren.

Alle Auftragskennungen sind kontogebunden. Auch Admins können keine fremden
Aufträge abrufen. JSON-Antworten und Downloads sind privat und nicht cachebar.
Die ZIP-Frist liegt genau 24 Stunden nach Fertigstellung und wird durch einen
Download nicht verlängert. Anonymisierung, Ablauf und fehlende Restore-Dateien
verhindern weitere Downloads. Details stehen im [Auskunftshandbuch](personal-data-export.md).

Typische Konfliktcodes sind `preview_expired`, `transfer_active`,
`export_invalidated` und `export_unavailable`. Zeilenergebnisse unterscheiden
`created`, `unchanged`, `conflict`, `invalid` und `failed`; während der Vorschau
beziehungsweise vor Verarbeitung wird `new` verwendet. Die vollständigen
Statuscodes und Response-Schemas werden aus den Handlern generiert.

## Auflagen in Sammlung und Tausch

Ein Sammlungseintrag verweist mit `issue_id` auf das Heft einer Auflage. `edition_specified: false` bedeutet bei
Exemplaren „Auflage unbekannt“ und bei Wünschen „Jede Auflage“. Antworten nennen beides mit `edition` und
`edition_specified`. Ist `edition.is_only` gesetzt, hat die Serie nur eine aktive Auflage, und der Name sagt
nichts aus.

- `POST /me/collection` setzt `edition_specified` ohne Angabe auf `true`, bei Wünschen auf `false`.
- `PATCH /me/collection/{id}` ändert die Auflage mit `issue_id`, `edition_specified` oder beidem. `GET /issues/{id}`
  nennt unter `editions` die möglichen Hefte.
- `cover_edition` nennt die Auflage oder frühere Veröffentlichung, zu der ein ersatzweise gezeigtes Cover gehört,
  zum Beispiel `1. Auflage` oder `Gespenster-Krimi 66`. Fehlt der Wert, ist `cover_local_path` das eigene Cover des
  Hefts.
- `GET /me/collection?issue_id={id}&any_edition=true` liefert die Einträge aller Auflagen mit einem Roman des Hefts.
- `GET /series` nennt je Serie unter `active_editions` die freigegebenen Auflagen, die Hauptauflage zuerst.

Vier Abfragen lassen sich mit `edition={key}` auf eine Auflage begrenzen. Der Schlüssel steht in `active_editions`:

| Abfrage | Ohne `edition` | Mit `edition` |
| --- | --- | --- |
| `GET /series/{slug}/issues` | Hefte der Hauptauflage | Hefte der Auflage |
| `GET /me/collection` | Einträge aller Auflagen | Einträge, deren Auflage feststeht |
| `GET /me/collection?status=missing` | Hefte der Hauptauflage, deren Romane in jeder Auflage fehlen | Hefte der Auflage, zu denen Exemplar und passender Wunsch fehlen |
| `GET /me/wanted/candidates` | Hefte der Hauptauflage, deren Romane in jeder Auflage fehlen | Hefte der Auflage ohne eigenes Exemplar |

Eine unbekannte oder ausgeblendete Auflage ergibt `404`. In der Sammlung ist zusätzlich `series_slug` nötig, sonst
antwortet die API mit `400`. `POST /me/wanted/bulk` legt Wünsche für jede Auflage an, mit `edition_specified: true`
nur für die genannten Hefte. `issue_number` findet Doppelbände unter beiden Nummern.

`GET /series/{slug}/issues?issue_number={n}` liefert die Seite, auf der dieses Heft steht, und nennt sie unter `page`.
Der Parameter geht `page` vor und achtet auf `per_page` und `edition`. Fehlt das Heft, ist die Antwort `404`.

`GET /me/collection/stats` und die Statistik öffentlicher Profile enthalten je Serie unter `editions` den Fortschritt
der Auflagen, von denen ein Exemplar vorhanden ist. `unknown_edition_copies` zählt Exemplare unbekannter Auflage.

Das frühere Freitextfeld `edition_label` gibt es nicht mehr. Welche Angebote zu welchem Wunsch passen, steht unter
[Matching-Regel](trading.md#matching-regel).

## Listen per Link teilen

`GET /me/list-shares` liefert die Freigaben der eigenen Wunsch- und Tauschliste.
`PUT /me/list-shares/{list_type}` speichert mit `enabled`, `show_edition` und
`show_condition` alle Einstellungen einer Liste (`wanted` oder `trade`). Wiederholungen sind
unschädlich, das Token bleibt gleich. `show_condition: true` ist bei der Wunschliste nicht
erlaubt (`400`). Solange eine Liste nicht geteilt wird, ist `token` leer.

`GET /shared-lists/{token}` ist ohne Anmeldung erreichbar und paginiert. Die Regeln für
sichtbare Felder stehen im [Architekturdokument](architecture.md#531-öffentliche-links).

## Community, Kommentare und Bewertungen

Ohne Anmeldung liefert `GET /users` Mitglieder mit öffentlichem Profil und öffentlicher Sammlung
und `GET /community/statistics` die Community-Statistik. `PUT` und `DELETE` auf
`/me/trades/{trade_id}/rating` verwalten die eigene Bewertung nach einem abgeschlossenen Tausch.

Lesestatus, Sterne und Kommentare gehören zum Roman und sind in jeder Auflage gleich. Die Endpunkte erwarten
deshalb die ID des Romans; Heft- und Sammlungsantworten nennen sie unter `novels`. `PUT
/me/reading-status/{novel_id}` liefert unter `series_progress` den neuen Fortschritt aller Serien, in denen der
Roman erscheint. Ein Heft gilt als gelesen, wenn `GET /me/reading-status` alle seine Romane nennt.

`GET /novels/{id}/rating` und `GET /novels/{id}/comments` sind ohne Anmeldung lesbar. Angemeldet
nennen sie zusätzlich die eigene Bewertung (`my_score`) und die eigenen Kommentare (`is_mine`).
Kommentare sind reiner Text: Clients dürfen `content` nicht als HTML oder Markdown ausgeben.
Berechnung, Sichtbarkeit und Fehlercodes stehen unter [Community](community.md).

`POST /novel-comments/{id}/reports` meldet einen fremden Kommentar, `POST
/me/trades/{trade_id}/rating/reports` die erhaltene Bewertung eines Tauschs. Beide erwarten `reason` und
optional `note` und lehnen unbekannte Felder ab. Ein Tausch nennt mit `received_rating_report` den Stand
der eigenen Meldung (`open`, `dismissed` oder `removed`) und mit `my_rating_removed`, dass die eigene
Bewertung entfernt wurde.

`GET /admin/reports` liefert die offenen Meldungen, höchstens die 100 ältesten je Art; `total` zählt
alle. `kind` unterscheidet `novel_comment` und `trade_rating`. Ein gemeldeter Kommentar nennt Roman und
ein Heft, das ihn enthält. `POST /admin/reports/{id}/remove-content`
und `/dismiss` entscheiden über alle offenen Meldungen zum selben Inhalt. `text` und `note` sind reiner
Text.

## Hefte und ihre Nachbarn

`GET /issues/{id}` nennt unter `previous` und `next` das vorherige und das nächste Heft derselben Auflage mit
`id`, `issue_number` und `issue_number_end`. Am Anfang und am Ende einer Auflage ist der Wert `null`.
Nummern ohne Heft werden übersprungen.

## Nachrichten zum Tausch

`GET /me/messages/{thread_id}` liefert den Beteiligten neben `data` und `next_before_id`
die `trade_id` der Unterhaltung. Über `GET /me/trades/{trade_id}` kann die Oberfläche die
vereinbarten Hefte anzeigen. Für fremde oder unbekannte Unterhaltungen bleibt es bei `404`.

## Tausche mit nur einer Bestätigung

`POST /me/trades/{trade_id}/cancel` antwortet mit `409 trade_receipt_confirmed`, sobald eine Seite den Erhalt
bestätigt hat. `GET /admin/trades` listet solche Tausche, die älteste Bestätigung zuerst und höchstens 100;
`total` zählt alle. `POST /admin/trades/{id}/cancel` bricht einen davon ab oder antwortet mit `409
trade_not_one_sided`. Regeln und Folgen stehen unter
[Wenn die zweite Bestätigung ausbleibt](trading.md#wenn-die-zweite-bestätigung-ausbleibt).

## Feedback und Hinweise für Admins

`POST /feedback` nimmt eine Nachricht an die Admins entgegen, mit und ohne Anmeldung. Pflicht sind
`message` (höchstens 4.000 Zeichen) und `submission_id`, eine zufällige UUID je Nachricht. Eine
Wiederholung mit derselben Kennung ist unschädlich und versendet nichts doppelt.

- `category` ist `bug`, `idea`, `usability` oder `other`.
- `route` ist ein Routenmuster wie `/series/[slug]`, nie die tatsächliche Adresse. Werte mit
  Suchparametern werden abgelehnt.
- `contact_email` ist nur ohne Anmeldung erlaubt. Angemeldete setzen stattdessen `reply_to_account`,
  wenn Admins an ihre bestätigte Adresse antworten dürfen.
- `website` bleibt immer leer.

Die Antwort `202` bedeutet: angenommen, die Zustellung läuft im Hintergrund. Sie nennt weder Empfänger
noch deren Anzahl. `FEEDBACK_UNAVAILABLE` (`503`) bedeutet, dass derzeit niemand Nachrichten empfangen
kann. Unbekannte Felder werden hier abgelehnt.

`GET /admin/warnings` liefert fehlgeschlagene Zustellungen ohne Inhalt der Nachricht und
veröffentlichte Serien, deren letzter Import scheiterte oder eine unvollständige Quelle fand. Bei Serien mit
mehreren aktiven Auflagen steht die betroffene unter `edition_name`. `setup` nennt
Einstellungen, die der Betreiber ergänzen oder entfernen sollte: `imprint_missing` (Pflichtangaben im
Impressum), `passkeys_disabled` und `privacy_version_ignored` (wirkungslose `PRIVACY_POLICY_VERSION`).
`POST /admin/feedback-deliveries/{id}/retry` reiht eine Zustellung erneut ein. Ist der Text bereits
gelöscht, antwortet die Operation mit `FEEDBACK_NOT_RETRYABLE`.

## Nur Tausch, keine Preise

LILLY ist nicht kommerziell. Die API kennt keine Preise, Währungen, Gebote, Käufe oder
Zahlungen, weder als Feld noch als Endpunkt. Für unbekannte Felder gilt:

- JSON-Anfragen ignorieren unbekannte Felder wie `price` oder `currency`. Sie werden weder
  gespeichert noch in Antworten zurückgegeben. Nur `POST /feedback` und die Meldungen lehnen sie ab.
- Importdateien der Sammlung lehnen unbekannte Felder und Spalten ab, siehe
  [Übertragungsvertrag](collection-transfer-format.md).

Notizen und Nachrichten sind freier Text, den LILLY nicht auswertet. Der Test
`scripts/tests/test_trade_only.py` prüft Vertrag, Datenbank, Abhängigkeiten und Oberfläche.
`monetary_fields_are_ignored_along_the_whole_trade_workflow` in `backend/src/routes/trades.rs`
prüft das Verhalten der Endpunkte.

## Erzeugen und prüfen

Router und Dokumentation entstehen gemeinsam aus den Handler-Annotationen in
`backend/src/routes/`. `backend/src/api.rs` führt diese Registrierungen zusammen;
Request- und Response-Schemas werden aus den Rust-DTOs abgeleitet.

```sh
python scripts/openapi.py
python scripts/openapi.py --check
```

Der zugrunde liegende Befehl `cargo run --locked -p lilly-backend -- openapi export`
benötigt weder eine laufende Datenbank noch Zugangsdaten, SMTP oder ein Erasure-Ledger.
Das Skript schreibt deterministisches UTF-8 mit LF-Zeilenenden. CI prüft die eingecheckte
Datei auf Übereinstimmung mit dem Code. Vertragsänderungen müssen mitexportiert werden.

## Lokale interaktive Dokumentation

`API_DOCS_ENABLED=true` aktiviert `/api/v1/docs/` und `/api/v1/openapi.json`.
Standardwert ist `false`; beide Ressourcen sind dann nicht vorhanden. Die lokale
Abnahme- und E2E-Konfiguration aktiviert sie ausdrücklich. In Produktivumgebungen
soll die Variable ausgeschaltet bleiben, solange interaktive Dokumentation nicht
bewusst benötigt wird.

Swagger UI, JavaScript und CSS werden aus dem Backend ausgeliefert. Es gibt keinen
CDN-Zugriff und keinen externen Schema-Validator. Nur die Dokumentationsrouten erhalten
eine für diese lokalen Ressourcen passende Content Security Policy; die restriktiven
Header der fachlichen API bleiben erhalten. „Try it out“ verwendet dieselben Cookies,
Berechtigungsprüfungen, Origin-Prüfungen und Ratenlimits wie die PWA. Schreibende
Operationen verändern echte Daten der angesprochenen Umgebung.

## Authentifizierung und Berechtigungen

- Passwort-Login setzt `access_token` und `refresh_token` als HttpOnly-Cookies.
  Clients verwenden Cookie-Sitzungen; ein Bearer-Token ist kein alternativer API-Vertrag.
- `POST /auth/refresh` erneuert die Sitzung und übernimmt die aktuelle Datenbankrolle.
  Ein bestehender Access-Token behält seine Rolle bis zum Ablauf, standardmäßig 15 Minuten.
  Kontodeaktivierung widerruft den Zugang zusätzlich über den vorhandenen Sitzungsmechanismus.
- Fehlt der Access-Token oder gilt er nicht mehr, antwortet der Server mit `401` und dem Code
  `SESSION_REQUIRED`, bevor er etwas ändert. Der Client erneuert dann die Sitzung und wiederholt die
  Anfrage einmal. Andere `401`, etwa nach einem falschen Passwort, tragen diesen Code nicht. Eine
  Erneuerung ersetzt auch den Refresh-Token, deshalb darf immer nur eine laufen.
- Neue Passwort-, OAuth- und Passkey-Konten erhalten die Rolle `user`. Administratoren entstehen
  über den dokumentierten Bootstrap-/CLI-Weg. Allgemeine Konto- und Profiloperationen
  vergeben keine Rollen.
- Alle `/admin/`-Operationen verlangen `admin`. Ohne Anmeldung antworten sie mit `401`,
  bei einer normalen Nutzerrolle mit `403`.
- Sammlungen, Nachrichten, Medien und Tauschvorgänge prüfen zusätzlich Eigentum,
  Teilnahme und Sichtbarkeit. Verborgene Ressourcen können mit `404` antworten.
- OAuth verwendet zusätzliche kurzlebige Flow-/Link-Cookies. Die Linkbestätigung
  benötigt auch `X-CSRF-Token`; der OAuth-Flow arbeitet mit State und PKCE.
- Passkey-Vorgänge bestehen aus `…/start` und `…/finish`. `start` liefert `ceremony_id`,
  `public_key` und `expires_in_seconds` und setzt das HttpOnly-Cookie `passkey_ceremony`; `finish`
  erwartet beides aus demselben Browser. Binärwerte sind Base64url ohne Auffüllzeichen wie in der
  JSON-Form von WebAuthn. `PASSKEY_CEREMONY_INVALID` bedeutet abgelaufen, verbraucht oder unbekannt:
  Der Vorgang beginnt dann neu. `PASSKEYS_UNAVAILABLE` meldet abgeschaltete Passkeys, die
  auch `GET /auth/options` mit `passkeys: false` nennt. Passkeys funktionieren nur in einem Browser
  unter dem konfigurierten Origin.
- Hat ein Konto einen zweiten Faktor, setzt `POST /auth/login` keine Sitzung. Die Antwort enthält
  `two_factor_required: true`, dazu kommt das HttpOnly-Cookie `two_factor_challenge`.
  `POST /auth/login/two-factor` mit `code` schließt die Anmeldung im selben Browser ab. Der Code
  stammt aus der Authenticator-App oder ist ein Wiederherstellungscode.
  `TWO_FACTOR_CODE_INVALID` erlaubt einen neuen Versuch, `TWO_FACTOR_CHALLENGE_INVALID` verlangt
  wieder das Passwort. `POST /auth/reauth/password` erwartet den Code im Feld `code` und meldet einen
  fehlenden mit `TWO_FACTOR_CODE_REQUIRED`.
- `/me/two-factor` und die Pfade darunter verwalten den zweiten Faktor. `setup` liefert das Geheimnis als
  Text, URI und QR-Code; aktiv wird es erst mit `confirm`. Die Wiederherstellungscodes stehen nur in der
  Antwort auf `confirm` und `recovery-codes`.
- Die Kontolöschung verlangt eine frische Anmeldung. Zur Wiederherstellung dient der
  gesondert dokumentierte Recovery-Cookie. Die Operationen definieren ihre jeweiligen
  Cookie-Anforderungen im OpenAPI-Vertrag.

Bei Browserzugriffen müssen schreibende Anfragen vom konfigurierten `APP_BASE_URL`-Origin
stammen. Beispiele sind relative URLs aus der PWA oder `fetch('/api/v1/auth/me',
{ credentials: 'same-origin' })` in derselben Umgebung.

Ein unabhängiger CLI-Client verwendet ebenfalls einen Cookie-Jar. Dieses Beispiel für
Bash, Python 3 und curl fragt das Passwort verdeckt ab und hält es aus den
Befehlsargumenten heraus. Die Basisadresse muss mit `APP_BASE_URL` übereinstimmen:

```sh
(
  set -euo pipefail
  umask 077
  mkdir -p .tmp
  LILLY_API_ORIGIN=http://localhost:18080
  python3 -c 'import getpass,json,sys; print("E-Mail: ", end="", file=sys.stderr); print(json.dumps({"email": input(), "password": getpass.getpass("Passwort: ")}))' |
    curl --fail-with-body --silent --show-error \
      --header "Origin: $LILLY_API_ORIGIN" \
      --header 'Content-Type: application/json' \
      --cookie-jar .tmp/lilly-api.cookies \
      --data-binary @- "$LILLY_API_ORIGIN/api/v1/auth/login"
  curl --fail-with-body --silent --show-error \
    --cookie .tmp/lilly-api.cookies "$LILLY_API_ORIGIN/api/v1/auth/me"
)
```

Die Cookie-Datei enthält Sitzungsdaten und bleibt im Git-ignorierten `.tmp/`-Verzeichnis.
Für einen Refresh wird sie mit `--cookie` gelesen und mit `--cookie-jar` aktualisiert;
`POST /api/v1/auth/refresh` verwendet denselben Origin-Header. Fachliche Operationen
wie `GET /api/v1/me/collection` verwenden anschließend denselben Cookie-Jar.

## Betriebsbereitschaft und Prozessüberwachung

`GET /api/v1/health` prüft Datenbank einschließlich Pool-Akquise, Medienverzeichnis,
Schreibzugriff auf `user-photos` und `user-photos/.tmp` sowie Live-Löschledger mit
einem gemeinsamen Zeitfenster von zwei Sekunden. Kleine Schreibproben werden
auch nach Abbruch oder Timeout durch ihre weiterlaufende Dateisystemaufgabe
bereinigt. Bei
Bereitschaft folgt HTTP 200 mit `{"status":"ok","database":true}`, sonst HTTP
503 mit `status: "degraded"`. `database` beschreibt ausschließlich die
Datenbankprüfung und kann bei einem Speicherfehler weiterhin `true` sein.
Interne Pfade und Fehlerdetails werden nicht veröffentlicht.

`GET /api/v1/health/live` liefert ohne Abhängigkeitszugriffe HTTP 200 mit
`{"status":"ok"}`. Beide Endpunkte sind öffentlich und vom allgemeinen
API-Rate-Limit ausgenommen. Deployment, Restore und Compose-Startabhängigkeiten
verwenden Readiness; eine Prozessüberwachung kann Liveness verwenden. Externe
SMTP-, OAuth- und Wiki-Dienste sind keine Readiness-Voraussetzungen.

## Antworten und Fehler

JSON ist das Standardformat. Bilder werden als `image/jpeg`, Datei-Uploads als
`multipart/form-data` übertragen. Erfolgreiche Löschungen können `204` ohne Body liefern;
Importstarts antworten asynchron mit `202`; OAuth- und Verifikationsabläufe verwenden
Redirects. Die konkrete Status-/Inhaltstyp-Kombination steht je Operation im Vertrag.

Jede Operation dokumentiert nur erreichbare Statuscodes aus ihrem Handler, den
aufgerufenen Diensten, der Eingabeprüfung und der Middleware. Das allgemeine
Ratenlimit kann bei allen fachlichen Operationen `429` liefern; die Origin-Prüfung
betrifft nur schreibende Methoden (`403`). Geschützte Leseoperationen können dennoch
`401` oder `403` liefern, etwa bei fehlender Anmeldung oder vorgemerkter Kontolöschung.
JSON-Eingaben berücksichtigen `400`, `413`, `415` und `422`; Multipart-Uploads folgen
ihrer eigenen Eingabeprüfung. Fachliche Fehler, die als Redirect oder als Ergebnis
innerhalb einer erfolgreichen Sync-Antwort behandelt werden, sind keine zusätzlichen
HTTP-Fehlerantworten dieser Operation.

Fehler verwenden ein gemeinsames JSON-Objekt:

```json
{
  "error": "Validation failed",
  "code": "validation_failed",
  "fields": { "email": "Invalid email format" }
}
```

`error` und `code` sind immer vorhanden, `fields` nur bei abgelehnten Feldern. `code` ist
stabil; Clients übersetzen ihn. `error` ist ein englischer Text für Entwickler, dessen
Wortlaut sich ändern kann. Er gehört nicht in die Oberfläche. Fehler ohne eigenen Code tragen
den allgemeinen Code ihres Status, etwa `not_found`. Alle Werte nennt die Aufzählung am
Schema `ApiError`; ihre Quelle ist `backend/src/error_codes.rs`. Auch
Framework-Ablehnungen, beispielsweise ungültiges JSON (`422`), werden in dieses Format
überführt. Bestehende Statuscodes und Header bleiben erhalten; interne Fehlermeldungen
werden nicht an Clients weitergegeben. `429` enthält `Retry-After` in Sekunden.

Listen verwenden die bestehenden Formate: gewöhnlich `data`, `page`, `per_page`, `total`,
bei der Import-Prüfliste `items` statt `data`. Nicht paginierte Endpunkte liefern Arrays.
Seiten sind 1-basiert; Grenzen und Normalisierung können je Endpunkt abweichen.
Clients sollen den jeweiligen Vertrag beachten und nicht allein aus der Länge der
ersten Seite auf Vollständigkeit schließen.

Kalenderdaten verwenden `YYYY-MM-DD`. `published_at: null` bedeutet ein unbekanntes
Erscheinungsdatum. Vorhandene Angaben müssen gültig sein. Zeitstempel mit UTC-Offset
verwenden `date-time`; historisch ohne Offset serialisierte UTC-Datenbankwerte werden
als `local-date-time` dokumentiert. Das ist eine Beschreibung des bestehenden Formats;
Clients dürfen diese Werte nicht als lokale Uhrzeit des Nutzers interpretieren.

Medien-Uploads verwenden das Feld `photo`. Die bestehenden Uploadgrenzen, MIME-/Bildprüfung,
Neukodierung und Zugriffsregeln gelten unverändert; die Fotopolicy ist über
`GET /media/photo-policy` abrufbar. Avatare und Sammlungsfotos besitzen eigene Operationen.

## Verträge testen und erweitern

- Rust prüft das Dokument gegen das offizielle OpenAPI-3.1-Schema, alle lokalen Referenzen,
  eindeutige Operation-IDs, Pfadparameter und Cookie-Security.
- Die gesamte registrierte Admin-API wird automatisch auf `401`/`403` geprüft.
- Reale Routerantworten und JSON-Fehler werden gegen die Response-Schemas validiert.
- Die Playwright-Fixture prüft abgeschlossene API-Antworten der bestehenden angemeldeten
  Browserabläufe. Zusätzliche Tests prüfen öffentliche/private Antworten, fehlerhafte
  Eingaben und Swagger UI einschließlich CSP und authentifizierter Ausführung.
- Unit-Tests prüfen auch den Vertragsvalidator selbst, insbesondere Nullable-Felder,
  Formate, Pfadzuordnung, Statuscodes, leere und binäre Antworten.

Neue Handler werden ausschließlich über die gemeinsame OpenAPI-Registrierung eingebunden.
Breaking Changes an Pfaden, Eingaben, Cookies, Statuscodes oder Antwortformaten benötigen
eine bewusste Kompatibilitätsentscheidung und gegebenenfalls eine neue API-Version.
Neue optionale Antwortfelder sind additive Änderungen. Noch nicht implementierte
Produktanforderungen werden nicht als verfügbare Operationen dokumentiert.
