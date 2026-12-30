# LILLY – Listing Inventory for Lovely Little Yellowbacks

## Architektur- und Designdokument

**Version 1.0** | Stand: 06. März 2026 | Basierend auf: Anforderungskatalog v1.0 | Autor: Holger Ehrmann

---

## Inhaltsverzeichnis

1. [Einleitung](#1-einleitung)
2. [Technologie-Stack](#2-technologie-stack)
3. [Systemarchitektur](#3-systemarchitektur)
4. [Datenbankschema](#4-datenbankschema)
5. [API-Design](#5-api-design)
6. [Datenimport-Architektur](#6-datenimport-architektur)
7. [PWA und Offline-Strategie](#7-pwa-und-offline-strategie)
8. [Deployment](#8-deployment)
9. [Projektstruktur](#9-projektstruktur)
10. [Sicherheitsarchitektur](#10-sicherheitsarchitektur)

---

## 1. Einleitung

Dieses Dokument beschreibt die technische Architektur und das Design der Anwendung LILLY (Listing Inventory for Lovely Little Yellowbacks). Es baut auf dem Anforderungskatalog v1.0 auf und überführt die dort definierten funktionalen und nicht-funktionalen Anforderungen in konkrete technische Entscheidungen.

Ziel ist es, eine klare technische Grundlage für die Implementierung zu schaffen, die sowohl für den Hauptentwickler als auch für zukünftige Open-Source-Beitragende verständlich und nachvollziehbar ist.

### 1.1 Design-Prinzipien

- **Performance first:** Der gewählte Tech-Stack (Svelte 5, Rust, MariaDB) priorisiert Geschwindigkeit und geringen Ressourcenverbrauch auf allen Ebenen.
- **Self-Hosting-Optimiert:** Alle Komponenten laufen in Docker-Containern auf einem einzelnen VPS. Keine Abhängigkeiten von Cloud-Diensten.
- **Modularer Datenimport:** Neue Heftroman-Serien können durch Hinzufügen eines Import-Moduls integriert werden, ohne Kerncode zu ändern.
- **API-First:** Das Frontend kommuniziert ausschließlich über eine dokumentierte REST-API mit dem Backend. Drittanbieter-Clients sind dadurch möglich.
- **Offline-fähig:** Die PWA-Architektur ermöglicht Grundfunktionen ohne Internetverbindung.

---

## 2. Technologie-Stack

### 2.1 Übersicht

| Komponente            | Technologie                | Details                                                                                   |
| --------------------- | -------------------------- | ----------------------------------------------------------------------------------------- |
| **Frontend**          | Svelte 5 / SvelteKit       | Runes-Reaktivität, SSR + CSR, Manifest und SvelteKit-Service-Worker                       |
| **UI-Framework**      | Skeleton UI + Tailwind CSS | Svelte-native Komponentenbibliothek, Tailwind für Utility-First-Styling, Dark/Light Mode  |
| **Backend / API**     | Rust + Axum                | Async HTTP-Framework auf Basis von Tokio, Tower-Middleware, modularer Router              |
| **Datenbank**         | MariaDB 13.1               | Stabiles Rolling Release; relationale Datenbank, InnoDB-Engine, Volltextsuche, MySQL-Kompatibilität |
| **DB-Zugriff**        | SQLx                       | Compile-time verified SQL-Queries, async, kein ORM-Overhead, Migrations-System            |
| **Authentifizierung** | Eigenbau: JWT + argon2id   | Access/Refresh-Token-Paar, argon2id für Passwort-Hashing, OAuth2-Client für Google/GitHub, Passkeys über `webauthn-rs`, optionaler zweiter Faktor (TOTP) |
| **API-Spezifikation** | OpenAPI 3.1 / Swagger      | Generiert via utoipa-Crate (Rust), Swagger-UI als Dev-Tool                                |
| **Dateispeicher**     | Lokales Dateisystem        | Strukturiertes Verzeichnis, Caddy Static Serving, automatische Bildkompression            |
| **Reverse Proxy**     | Caddy v2 + Traefik         | Traefik terminiert produktives HTTPS; Caddy verteilt interne Web-/API-Anfragen und öffentliche Referenzcover |
| **Containerisierung** | Docker + Docker Compose    | Multi-Container-Setup, isolierte Services, einfaches Deployment                           |
| **Wiki-Importer**     | Rust (reqwest)             | CLI-Tool und Cronjob-fähig, strukturierte MediaWiki-API, modulare Adapter                 |
| **i18n**              | Paraglide.js (SvelteKit)   | Typsichere Übersetzungen, Tree-Shaking, initiale Sprache Deutsch                          |

### 2.2 Begründung der Kernentscheidungen

**Svelte 5 / SvelteKit als Frontend**

Svelte 5 kompiliert Komponenten zur Build-Zeit zu optimiertem JavaScript, wodurch kein Framework-Runtime-Overhead im Browser entsteht. Das neue Runes-System bietet fein-granulare Reaktivität. SvelteKit liefert Routing, SSR, die `$app/manifest`-Buildlisten und die Build-Pipeline aus einer Hand. LILLY verwendet den eigenen SvelteKit-Service-Worker ohne zusätzliches PWA-Plugin. Skeleton UI bietet als Svelte-native Komponentenbibliothek hochwertige, barrierefreie UI-Komponenten auf Tailwind-Basis.

**Rust mit Axum als Backend**

Rust bietet Memory Safety ohne Garbage Collector und ermöglicht extrem ressourceneffiziente Server-Anwendungen – ideal für Self-Hosting auf einem einzelnen VPS. Axum ist das modernste async Web-Framework im Rust-Ökosystem, aufgebaut auf dem bewährten Tokio-Runtime und dem Tower-Middleware-Stack. SQLx als Datenbankschicht prüft SQL-Queries bereits zur Compile-Zeit gegen das tatsächliche Datenbankschema, was eine ganze Klasse von Laufzeitfehlern eliminiert.

**MariaDB als Datenbank**

MariaDB ist ein ausgereiftes, performantes RDBMS mit vollständiger MySQL-Kompatibilität. Die relationalen Datenstrukturen von LILLY (Serien, Hefte, Sammlungen, Tausche) profitieren von referentieller Integrität und JOIN-Operationen. MariaDB bietet zudem integrierte Volltextsuche, die für die Heft- und Seriensuche genutzt werden kann. Die breite Hosting-Kompatibilität erleichtert Self-Hosting und Community-Deployments.

**Caddy als Reverse Proxy**

In Produktion übernimmt der vorhandene gemeinsame Traefik-Proxy die TLS-Terminierung und Zertifikatsverwaltung. Caddy verteilt die intern weitergeleiteten HTTP-Anfragen an Frontend und API und stellt ausschließlich öffentliche Referenzcover statisch bereit. Private Sammlungsfotos werden zugriffskontrolliert über die Backend-API ausgeliefert.

---

## 3. Systemarchitektur

### 3.1 Komponentendiagramm

Produktiver Eingang vor dem gezeigten Caddy ist der gemeinsame Traefik-Proxy.
Wiki-Importe laufen im Backend als Worker oder über dessen CLI.

```
┌──────────────────────────────────────────────────────────────┐
│                      Docker Host (VPS)                        │
│                                                              │
│  ┌────────────┐    ┌────────────┐    ┌──────────────┐        │
│  │   Caddy    │    │  SvelteKit │    │  Rust / Axum │        │
│  │  (Reverse  │────│  (Frontend │    │   (Backend)  │        │
│  │   Proxy)   │    │   SSR/PWA) │────│  REST API    │        │
│  └────────────┘    └────────────┘    └──────┬───────┘        │
│       │                                     │                │
│       │  Static Files          ┌────────────┘                │
│       └────────────────────────┤   MariaDB    │              │
│  ┌────────────┐                │   13.1       │              │
│  │   /media   │                └──────────────┘              │
│  │  (Volume)  │                                              │
│  └────────────┘  ┌────────────────────────┐                  │
│                  │   Wiki-Importer (Cron)  │                  │
│                  │   Rust CLI: reqwest +   │                  │
│                  │   MediaWiki → MariaDB   │                  │
│                  └────────────────────────┘                   │
└──────────────────────────────────────────────────────────────┘
```

### 3.2 Container-Übersicht (Docker Compose)

Der produktive LILLY-Stack besteht aus vier Docker-Services. Traefik wird außerhalb dieses Projekts betrieben; Wiki-Importe verwenden Backend-Worker und Backend-CLI.

| Container  | Image                                       | Port (intern)    | Aufgabe                                                                           |
| ---------- | ------------------------------------------- | ---------------- | --------------------------------------------------------------------------------- |
| `caddy`    | `caddy:2.11.9-alpine`                       | 80 intern; Host 127.0.0.1:8091 | Internes Routing hinter Traefik, statische Referenzcover unter `/media/covers/` |
| `frontend` | `node:26.15.1-alpine` + Build                | 3000 (intern)    | SvelteKit SSR-Server, liefert PWA-Shell und pre-rendered Pages                    |
| `backend`  | `rust:1.100.1-slim-trixie` + `debian:trixie-slim` | 8080 (intern)    | REST API (Axum), Authentifizierung, Business-Logik, Bildverarbeitung              |
| `db`       | `mariadb:13.1.2`                            | 3306 (intern)    | Persistente Datenhaltung, Volltextindex; automatische Aktualisierung der Systemtabellen |

### 3.3 Request-Flow

Der typische Ablauf einer Nutzeranfrage:

1. **Client → Traefik → Caddy:** Traefik nimmt HTTPS auf Port 443 an, terminiert TLS und leitet über das gemeinsame Proxy-Netz an den internen Caddy-Port 80 weiter. Caddy routet anhand des Pfades.
2. **Caddy → Frontend:** Seiten-Requests (HTML, JS, CSS) werden an den SvelteKit-Server (Port 3000) weitergeleitet. SvelteKit liefert SSR-gerenderte Seiten oder die PWA-Shell.
3. **Caddy → Backend:** API-Requests unter `/api/*` werden direkt an den Axum-Server (Port 8080) geroutet.
4. **Caddy → Dateisystem:** Nur Referenzcover unter `/media/covers/*` werden statisch aus dem gemounteten Volume ausgeliefert. Nutzerfotos laufen immer über den autorisierenden API-Endpunkt; andere `/media/*`-Pfade liefern `404`.
5. **Backend → MariaDB:** Der Axum-Server kommuniziert über SQLx mit MariaDB für alle Datenoperationen.

---

## 4. Datenbankschema

Das folgende Schema definiert die Kernentitäten und ihre Beziehungen. Alle Tabellen verwenden InnoDB als Storage Engine und UTF-8mb4 als Zeichensatz.

### 4.1 Tabelle: `series`

| Spalte             | Typ          | Constraint              | Beschreibung                                                                                                                                   |
| ------------------ | ------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | INT UNSIGNED | PK, AUTO_INC            | Primärschlüssel                                                                                                                                |
| `name`             | VARCHAR(255) | NOT NULL, UQ            | Serienname (z. B. „Maddrax – Die dunkle Zukunft der Erde")                                                                                     |
| `slug`             | VARCHAR(255) | NOT NULL, UQ            | URL-freundlicher Bezeichner (z. B. „maddrax")                                                                                                  |
| `publisher`        | VARCHAR(255) | NULL                    | Verlag                                                                                                                                         |
| `genre`            | VARCHAR(100) | NULL                    | Genre (Science-Fiction, Horror, Western etc.)                                                                                                  |
| `frequency`        | VARCHAR(50)  | NULL                    | Erscheinungsrhythmus (wöchentlich, 14-tägig etc.)                                                                                              |
| `total_issues`     | INT UNSIGNED | NULL                    | Bekannte Gesamtzahl Hefte, NULL solange unbekannt                                                                                              |
| `status`           | ENUM         | NOT NULL                | 'running' (laufend), 'completed' (abgeschlossen) oder 'cancelled' (eingestellt)                                                                |
| `active`           | BOOLEAN      | NOT NULL, DEF 0         | Ob die Serie für normale Nutzer sichtbar ist. Importierte Serien starten als inaktiv und müssen von einem Admin nach Prüfung aktiviert werden. |
| `source_key`       | VARCHAR(64)  | NULL, UQ mit Quell-ID   | Stabile Quellenart, z. B. `maddraxikon`                                                                                                        |
| `source_record_id` | VARCHAR(255) | NULL, UQ mit Quellenart | Stabile ID des Serienrecords in der Quelle                                                                                                     |
| `source_url`       | VARCHAR(500) | NULL                    | URL der Datenquelle (Wiki)                                                                                                                     |
| `created_at`       | TIMESTAMP    | NOT NULL                | Erstellungszeitpunkt                                                                                                                           |
| `updated_at`       | TIMESTAMP    | NOT NULL                | Letzter Sync-Zeitpunkt                                                                                                                         |

Ein Vollimport aktualisiert Name, Verlag, Genre, Erscheinungsrhythmus, Status und Quell-URL, ohne
die ID, den Slug, die Freigabe oder vorhandene Hefte und Sammlungseinträge zu ändern. Nennt die
Quelle keine Gesamtzahl, gilt nach einem erfolgreichen Lauf die Zahl der gelisteten beziehungsweise
gespeicherten Hefte, je nachdem, welche größer ist. Ein fehlgeschlagener Lauf behält die zuletzt
bekannte Zahl. Eine unbekannte Gesamtzahl bleibt `null` und wird in der Oberfläche weggelassen.

### 4.2 Tabelle: `issues`

| Spalte             | Typ          | Constraint                                 | Beschreibung                                                  |
| ------------------ | ------------ | ------------------------------------------ | ------------------------------------------------------------- |
| `id`               | INT UNSIGNED | PK, AUTO_INC                               | Primärschlüssel                                               |
| `series_id`        | INT UNSIGNED | FK, NOT NULL                               | Fremdschlüssel auf series.id                                  |
| `edition_id`       | INT UNSIGNED | FK, NOT NULL                               | Auflage, muss zur selben Serie gehören                        |
| `issue_number`     | INT UNSIGNED | NOT NULL                                   | Heftnummer innerhalb der Auflage                              |
| `issue_number_end` | INT UNSIGNED | NULL, größer als `issue_number`            | Letzte Nummer eines Hefts mit mehreren Nummern (Doppelband)   |
| `title`            | VARCHAR(500) | NOT NULL                                   | Titel des Heftes                                              |
| `author`           | VARCHAR(500) | NULL                                       | Autor(en), kommasepariert                                     |
| `published_at`     | DATE         | NULL                                       | Ersterscheinungsdatum                                         |
| `cycle`            | VARCHAR(255) | NULL                                       | Zyklus / Handlungsabschnitt                                   |
| `cover_url`        | VARCHAR(500) | NULL                                       | URL zum Cover-Bild in der Wiki-Quelle                         |
| `cover_local_path` | VARCHAR(500) | NULL                                       | Relativer Pfad zum lokal gespeicherten Cover im /media-Volume |
| `source_key`       | VARCHAR(64)  | NULL, UQ mit Quell-ID, paarweise gesetzt   | Stabile Quellenart                                            |
| `source_record_id` | VARCHAR(255) | NULL, UQ mit Quellenart, paarweise gesetzt | Stabile ID des Hefts in der Quelle                            |
| `source_wiki_url`  | VARCHAR(500) | NULL                                       | Link zum Wiki-Eintrag des Heftes                              |
| `created_at`       | TIMESTAMP    | NOT NULL                                   | Import-Zeitpunkt                                              |

_Unique Indizes: `(edition_id, issue_number)` verhindert doppelte Hefteinträge pro Auflage;
`(source_key, source_record_id)` verhindert doppelte Quellenidentitäten. Eine Check-Constraint
erlaubt für die beiden Provenienzfelder nur gemeinsam `NULL` oder gemeinsam gesetzte Werte._

#### 4.2.1 Auflagen und Romane

Ein Heft gehört zu genau einer Auflage und enthält einen oder mehrere Romane (DI-041). Derselbe Roman
kann in mehreren Auflagen unter verschiedenen Nummern erscheinen.

```mermaid
erDiagram
    series ||--|{ editions : "hat"
    editions ||--o{ issues : "enthält"
    issues ||--|{ issue_novels : "enthält"
    novels ||--o{ issue_novels : "erscheint in"
    issues ||--o{ collection_entries : "Exemplar von"
```

- `editions`: `series_id`, `edition_key` (stabiler Schlüssel innerhalb der Serie, z. B. `2`), `name`,
  `identification` (optionales Erkennungsmerkmal, z. B. „grüner Rand“), `sort_order`, `is_main`, `active`,
  `source_url` und Zeitstempel. Ein Trigger legt die Hauptauflage mit Schlüssel `1` zusammen mit der
  Serie an. Die Datenbank lehnt eine zweite Hauptauflage ebenso ab wie das Löschen oder Umwandeln der
  vorhandenen.
- `novels`: `title`, `source_key` und `source_record_id` (paarweise gesetzt und eindeutig) sowie
  `created_at`. Autoren, Datum, Cover und Schlagwörter bleiben am Heft. `cover_publication` und die übrigen
  Felder `cover_*` beschreiben nur das Cover einer Erstveröffentlichung in einer anderen Reihe, siehe unten.
- `issue_novels`: `issue_id`, `position` (ab 1) und `novel_id`. Ein Heft enthält jeden Roman höchstens
  einmal. Ein Roman lässt sich nicht löschen, solange ihn ein Heft enthält.

Der Import findet den Roman zuerst über das vorhandene Heft, dann über die Quellenidentität und legt ihn
sonst neu an. So bleibt er auch bei einer umbenannten Wikiseite derselbe.

Der Import liest die Hauptauflage Heft für Heft und leitet die Hefte weiterer Auflagen daraus ab (DI-042,
siehe [6.2](#62-import-ablauf)). Jede Abfrage nach Serie oder Nummer nennt deshalb die Auflage: Heftliste,
fehlende Hefte, Wunschkandidaten, Statistiken und Lesefortschritt verwenden ohne Angabe die Hauptauflage. Ob ein
Roman vorhanden ist, richtet sich dann nach allen Auflagen. Die eigene Sammlung, Tausche, Sammlungsdateien und der
Offline-Bestand enthalten Hefte aller aktiven Auflagen. Welche Abfragen sich mit `edition` auf eine Auflage
begrenzen lassen, steht in [api.md](api.md#auflagen-in-sammlung-und-tausch).

In der Oberfläche steht die gewählte Auflage in der Adresse (`?edition=2`). Bei der Hauptauflage fehlt der
Parameter, damit jede Ansicht genau eine Adresse hat. „Wünsche hinzufügen“ beginnt dagegen mit „Jede Auflage“ und
nennt dort auch die Hauptauflage (`?edition=1`).

Eine weitere Auflage ist erst sichtbar, wenn die Serie und die Auflage selbst aktiv sind. Hefte einer
inaktiven Auflage beantwortet die API mit `404`. Sammlungseinträge dazu bleiben gespeichert und in der
Datenauskunft, erscheinen aber wie bei einer ausgeblendeten Serie nicht in Sammlung, Listen und Tausch.

Hat ein Heft kein eigenes Cover, liefert die API das Cover der Hauptauflage und nennt sie unter
`cover_edition`; die Oberfläche zeigt dann „Cover: 1. Auflage“. Bei einem Doppelband ist es das Cover
des ersten Romans, der eines hat. Fehlt der Roman in der Hauptauflage, erscheint das Cover seiner
Erstveröffentlichung in einer anderen Reihe, zum Beispiel „Cover: Gespenster-Krimi 66“. Es ist am Roman
gespeichert und gilt deshalb für alle seine Auflagen.

Eine Heftantwort nennt unter `edition` die eigene Auflage. `editions` enthält alle sichtbaren Hefte mit
einem gemeinsamen Roman, das Heft selbst eingeschlossen. Die Liste ist leer, wenn es nichts auszuwählen
gibt; dann zeigt der Hefteditor kein Auswahlfeld.

### 4.3 Tabelle: `users`

| Spalte              | Typ          | Constraint           | Beschreibung                                                                            |
| ------------------- | ------------ | -------------------- | --------------------------------------------------------------------------------------- |
| `id`                | INT UNSIGNED | PK, AUTO_INC         | Primärschlüssel                                                                         |
| `email`             | VARCHAR(255) | NOT NULL, UQ         | E-Mail-Adresse (verschlüsselt gespeichert)                                              |
| `password_hash`     | VARCHAR(255) | NULL                 | argon2id-Hash (NULL bei reinem OAuth-Login)                                             |
| `display_name`      | VARCHAR(100) | NOT NULL             | Anzeigename / Sammlername                                                               |
| `role`              | ENUM         | NOT NULL, DEF 'user' | 'user' \| 'admin' — Benutzerrolle. Admins können Imports starten und Serien verwalten.  |
| `avatar_path`       | VARCHAR(500) | NULL                 | Interner zufälliger Storage Key des normalisierten Avatars; wird nie per API ausgegeben |
| `location`          | VARCHAR(255) | NULL                 | Standort (freiwillig, für Tausch-Nähe)                                                  |
| `profile_public`    | BOOLEAN      | NOT NULL, DEF 0      | Profil öffentlich sichtbar?                                                             |
| `collection_public` | BOOLEAN      | NOT NULL, DEF 0      | Sammlung einschließlich persönlicher Heftnotizen öffentlich sichtbar?                   |
| `created_at`        | TIMESTAMP    | NOT NULL             | Registrierungszeitpunkt                                                                 |

OAuth-Identitäten und Einwilligungen sind normalisiert:

- `oauth_identities`: `user_id`, Provider, unveränderliches Provider-Subject sowie letzter Login;
  Unique-Constraints auf `(provider, provider_subject)` und `(user_id, provider)` verhindern
  Identitätsübernahme und doppelte Verknüpfungen.
- `privacy_consents`: unveränderliche Policy-Version, Zeitpunkt und Registrierungsweg
  (`password`, `google`, `github`, `passkey`, `legacy`). Die Fremdschlüssel werden bei Kontolöschung
  kaskadiert.
- `oauth_authorization_flows` und `pending_oauth_links`: ausschließlich kurzlebige, serverseitige
  Zustände. State, Browserbindung und Link-Token werden nur gehasht gespeichert und nach Ablauf
  bereinigt.

#### 4.3.1 Tabelle: `password_reset_tokens`

| Spalte       | Typ             | Constraint            | Beschreibung                                        |
| ------------ | --------------- | --------------------- | --------------------------------------------------- |
| `id`         | BIGINT UNSIGNED | PK, AUTO_INC          | Technischer Schlüssel                               |
| `user_id`    | INT UNSIGNED    | FK, NOT NULL, CASCADE | Zugehöriges Passwortkonto                           |
| `token_hash` | CHAR(64)        | NOT NULL, UNIQUE      | SHA-256-Hash; der rohe Token wird nicht persistiert |
| `created_at` | DATETIME(6)     | NOT NULL              | Ausstellungszeitpunkt                               |
| `expires_at` | DATETIME(6)     | NOT NULL, INDEX       | Ablaufzeitpunkt                                     |
| `used_at`    | DATETIME(6)     | NULL                  | Verbrauch beziehungsweise Invalidierung             |

Das Ersetzen und Verbrauchen erfolgt transaktional. Beim erfolgreichen Verbrauch werden alle noch
aktiven Reset-Tokens des Nutzers markiert, sein Passwort aktualisiert und sämtliche Refresh-Tokens
widerrufen.

#### 4.3.2 Tabellen für Passkeys und Sicherheitsereignisse

LILLY erhält nie den privaten Schlüssel, die Geräte-PIN oder biometrische Daten. Gespeichert
werden nur öffentliche Prüfdaten und Verwaltungsangaben:

- `users.webauthn_user_handle`: zufälliger Wert mit 16 Byte je Konto, der erst mit dem ersten
  Passkey entsteht. Er enthält keine Kontodaten und erscheint in keiner fachlichen API-Antwort.
- `passkey_credentials`: Konto, Credential-ID (höchstens 1023 Byte, über alle Konten eindeutig),
  geprüfter öffentlicher Schlüssel mit Signaturzähler, Transportwegen und Backup-Kennzeichen in
  einem versionierten JSON-Umschlag, Name, Erstellung und letzte Nutzung. Attestierungsdaten werden
  vor dem Speichern entfernt.
- `passkey_ceremonies`: ein Datensatz je begonnenem Vorgang mit Art, Ablaufzeit, gegebenenfalls
  Konto oder Wiederherstellungslink sowie den Hashes von Vorgangskennung und Browser-Cookie. Der
  Zustand mit der Challenge wird beim ersten Einlösen gelöscht.
- `passkey_recovery_tokens`: SHA-256-Hash, Ablauf und Verbrauch eines Wiederherstellungslinks.
- `security_events`: Konto, Aktion, Zeitpunkt und ein mit Serverschlüssel gebildeter Fingerabdruck
  der Client-Adresse. Namen, Adressen, Credentials und Challenges stehen nicht darin.

Alle Fremdschlüssel auf `users` kaskadieren bei der Kontolöschung.

#### 4.3.3 Tabellen für den zweiten Faktor

Zeilen entstehen erst, wenn eine Person den zweiten Faktor einrichtet:

- `two_factor_credentials`: höchstens ein aktives Geheimnis je Konto, dazu der Zeitschritt des zuletzt
  angenommenen Codes. Das Geheimnis ist mit AES-256-GCM verschlüsselt und an die Konto-ID gebunden.
- `two_factor_setups`: ein begonnenes, noch nicht bestätigtes Geheimnis mit zehn Minuten Laufzeit.
- `two_factor_recovery_codes`: SHA-256-Hashes der Wiederherstellungscodes und ihr Verbrauch.
- `two_factor_challenges`: Anmeldungen, deren Passwort stimmte und deren Code noch fehlt, mit dem Hash
  des Browser-Cookies, der `session_version` und der Zahl falscher Codes.

#### 4.3.4 Tabellen für Feedback

- `feedback_submissions`: Text, optionale Kategorie, Routenmuster, App-Version, Zeitpunkt und ob die
  Person angemeldet war. `user_id` ist nur gesetzt, wenn eine angemeldete Person Rückfragen erlaubt,
  `contact_email` nur bei freiwilliger Angabe ohne Anmeldung. Die vom Browser gewählte
  `submission_key` ist eindeutig und verhindert doppelte Meldungen.
- `feedback_deliveries`: eine Zustellung je Meldung und Admin mit Status, Versuchen, nächstem Termin
  und Fehlerart. Adressen und Texte des Mailservers stehen nicht darin.

Alle Fremdschlüssel beider Abschnitte auf `users` kaskadieren bei der Kontolöschung.

### 4.4 Tabelle: `collection_entries`

| Spalte            | Typ              | Constraint      | Beschreibung                                                                                                                            |
| ----------------- | ---------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | INT UNSIGNED     | PK, AUTO_INC    | Primärschlüssel                                                                                                                         |
| `user_id`         | INT UNSIGNED     | FK, NOT NULL    | Fremdschlüssel auf users.id (ON DELETE CASCADE)                                                                                         |
| `issue_id`        | INT UNSIGNED     | FK, NOT NULL    | Fremdschlüssel auf issues.id; das Heft bestimmt die Auflage                                                                             |
| `copy_number`     | TINYINT UNSIGNED | NOT NULL, DEF 1 | Technische Exemplarnummer; bei automatischer Vergabe die kleinste freie Nummer von 1 bis 255                                            |
| `edition_specified` | BOOLEAN          | NOT NULL, DEF 1 | `FALSE` bedeutet „Auflage unbekannt“, bei Wünschen „Jede Auflage“ (siehe [5.3](#53-abgeleitete-tausch--und-wunschlisten))               |
| `condition_grade` | ENUM             | NULL            | 'Z0' \| 'Z1' \| 'Z2' \| 'Z3' \| 'Z4'; nur bei `wanted` optional, bei `owned` und `duplicate` durch die Domänenvalidierung verpflichtend |
| `status`          | ENUM             | NOT NULL        | 'owned' \| 'duplicate' \| 'wanted'                                                                                                      |
| `notes`           | TEXT             | NULL            | Persönliche Notizen                                                                                                                     |
| `created_at`      | TIMESTAMP        | NOT NULL        | Zeitpunkt der Erfassung                                                                                                                 |
| `updated_at`      | TIMESTAMP        | NOT NULL        | Letzte Änderung                                                                                                                         |

_Unique Index: `(user_id, issue_id, copy_number)` – ein Nutzer kann dasselbe Heft mehrfach erfassen, und jedes physische Exemplar bleibt eindeutig identifiziert. Der zusätzliche Index `(status, issue_id, user_id)` beschleunigt Angebots-, Wunsch- und Matching-Abfragen._

#### 4.4.1 Tabelle: `novel_reading_status`

| Spalte     | Typ          | Constraint   | Beschreibung                                                      |
| ---------- | ------------ | ------------ | ----------------------------------------------------------------- |
| `user_id`  | INT UNSIGNED | PK, FK       | Fremdschlüssel auf users.id (ON DELETE CASCADE)                   |
| `novel_id` | INT UNSIGNED | PK, FK, IDX  | Fremdschlüssel auf novels.id (ON DELETE CASCADE)                  |
| `read_at`  | DATETIME     | NOT NULL     | Zeitpunkt der ersten Markierung; Wiederholungen ändern ihn nicht  |

_Eine Zeile bedeutet „gelesen“, eine fehlende Zeile „ungelesen“. Der Status gilt in jeder Auflage; ein Heft gilt als gelesen, sobald alle seine Romane gelesen sind. Die Tabelle verweist bewusst nicht auf `collection_entries`: Geliehene Hefte können gelesen sein, und das Entfernen eines Exemplars löscht den Lesestatus nicht._

#### 4.4.2 Tabelle: `list_shares`

| Spalte           | Typ          | Constraint       | Beschreibung                                                                 |
| ---------------- | ------------ | ---------------- | ---------------------------------------------------------------------------- |
| `user_id`        | INT UNSIGNED | PK, FK           | Fremdschlüssel auf users.id (ON DELETE CASCADE)                              |
| `list_type`      | ENUM         | PK               | 'wanted' \| 'trade'                                                          |
| `share_token`    | CHAR(43)     | UNIQUE, NOT NULL | Zufälliger geheimer Teil des Links (32 Bytes, Base64url)                     |
| `enabled`        | BOOLEAN      | NOT NULL, DEF 0  | Link ist erreichbar                                                          |
| `show_edition`   | BOOLEAN      | NOT NULL, DEF 0  | Auflage öffentlich zeigen                                                    |
| `show_condition` | BOOLEAN      | NOT NULL, DEF 0  | Zustand öffentlich zeigen; nur für die Tauschliste                           |
| `created_at`     | DATETIME     | NOT NULL         | Erste Speicherung                                                            |
| `updated_at`     | DATETIME     | NOT NULL         | Letzte Änderung                                                              |

_Die Tabelle speichert nur die Freigabe, keine Listeneinträge. Eine fehlende Zeile bedeutet „nie geteilt“. Beim Abschalten bleibt die Zeile erhalten, damit derselbe Link später wieder gilt._

### 4.5 Tabelle: `collection_photos`

| Spalte        | Typ          | Constraint       | Beschreibung                                                           |
| ------------- | ------------ | ---------------- | ---------------------------------------------------------------------- |
| `id`          | INT UNSIGNED | PK, AUTO_INC     | Primärschlüssel                                                        |
| `entry_id`    | INT UNSIGNED | FK, NOT NULL     | Fremdschlüssel auf collection_entries.id (ON DELETE CASCADE)           |
| `storage_key` | VARCHAR(128) | UNIQUE, NOT NULL | Servergenerierter, nicht erratbarer Schlüssel im privaten Media-Volume |
| `media_type`  | VARCHAR(32)  | NOT NULL         | Kanonischer MIME-Typ des gespeicherten Derivats                        |
| `byte_size`   | INT UNSIGNED | NOT NULL         | Größe des normalisierten Derivats                                      |
| `width`       | INT UNSIGNED | NOT NULL         | Verifizierte Breite des Derivats                                       |
| `height`      | INT UNSIGNED | NOT NULL         | Verifizierte Höhe des Derivats                                         |
| `sort_order`  | TINYINT      | NOT NULL, 0–3    | Stabiler Foto-Slot innerhalb des Sammlungsexemplars                    |
| `created_at`  | TIMESTAMP    | NOT NULL         | Upload-Zeitpunkt                                                       |

_Unique Index: `(entry_id, sort_order)` – zusammen mit einer `FOR UPDATE`-Sperre des
Sammlungseintrags verhindert er, dass parallele Uploads das Viererlimit überschreiten. Offene
Dateilöschungen werden in `media_deletion_jobs` persistiert und beim Backend-Start idempotent
wiederholt._

### 4.6 Tabelle: `import_jobs`

| Spalte                                | Typ          | Constraint              | Beschreibung                                                                                                 |
| ------------------------------------- | ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`                                  | INT UNSIGNED | PK, AUTO_INC            | Primärschlüssel                                                                                              |
| `series_id`                           | INT UNSIGNED | FK, NOT NULL            | Fremdschlüssel auf series.id (ON DELETE CASCADE)                                                             |
| `adapter_name`                        | VARCHAR(100) | NOT NULL                | Name des verwendeten Import-Adapters (z. B. „maddrax")                                                       |
| `source_key`                          | VARCHAR(64)  | NULL                    | Snapshot der verwendeten Quellenart                                                                          |
| `status`                              | ENUM         | NOT NULL, DEF 'pending' | `pending` \| `running` \| `completed` \| `completed_with_errors` \| `failed` \| `cancelled` \| `interrupted` |
| `total_issues`                        | INT UNSIGNED | NOT NULL, DEF 0         | Anzahl der im Vollscan gemeldeten Quellhefte                                                                 |
| `imported_issues`                     | INT UNSIGNED | NOT NULL, DEF 0         | Legacy-Aggregat aus `created + updated + unchanged`                                                          |
| `created_issues` / `updated_issues`   | INT UNSIGNED | NOT NULL, DEF 0         | Neu angelegte und fachlich geänderte Hefte                                                                   |
| `unchanged_issues` / `skipped_issues` | INT UNSIGNED | NOT NULL, DEF 0         | Unveränderte und bewusst übersprungene Hefte                                                                 |
| `failed_issues`                       | INT UNSIGNED | NOT NULL, DEF 0         | Recordbezogen fehlgeschlagene Hefte                                                                          |
| `error_message`                       | TEXT         | NULL                    | Kompakte Fehlerzusammenfassung                                                                               |
| `cancel_requested_at`                 | DATETIME     | NULL                    | Persistenter kooperativer Abbruchwunsch                                                                      |
| `cancel_requested_by`                 | INT UNSIGNED | FK, NULL                | Erster Admin, der den Abbruch angefordert hat; `ON DELETE SET NULL`                                          |
| `retry_of_job_id`                     | INT UNSIGNED | FK, NULL                | Verknüpfung zum Ursprungslauf                                                                                |
| `started_by`                          | INT UNSIGNED | FK, NULL                | Admin bei manuellen Läufen; NULL beim Scheduler                                                              |
| `started_at` / `completed_at`         | DATETIME     | NULL                    | Laufzeitgrenzen                                                                                              |
| `created_at` / `updated_at`           | DATETIME     | NOT NULL                | Anlage und letzter persistierter Fortschritt                                                                 |

Die Zähler beschreiben nur die Hauptauflage. Ergebnisse je Heft stehen in `import_job_results`, eindeutig je Job, `edition_key` und Heftnummer; daraus berechnet die Prüfansicht die Zahlen weiterer Auflagen.

Recordbezogene Fehler liegen zusätzlich in `import_job_errors` mit Job, Quelle, `edition_key`, optionaler Heftnummer und Quell-ID, Verarbeitungsstufe und Meldung. Verwaiste aktive Jobs werden nach einem Neustart als `interrupted` sichtbar; sie werden nicht still fortgesetzt.

Rollenbeförderungen werden separat in `role_change_events` gespeichert. Das Audit enthält
vorherige und neue Rolle, Methode (`admin_email_bootstrap` oder `cli`) und Zeitpunkt. Es
entsteht nur bei einer echten Rollenänderung und bleibt nach einer Accountlöschung erhalten.

### 4.7 Tabellen: trades, messages, novel_ratings, novel_comments, content_reports

Die verbleibenden Tabellen folgen demselben Muster. Hier eine kompakte Übersicht der Kernfelder:

**trades**

- `id`, `initiator_id` (FK users), `responder_id` (FK users), `status` ENUM('proposed', 'accepted', 'completed', 'cancelled'), `completed_at`, `created_at`, `updated_at`

**trade_items**

- Unveränderliche Snapshots des angebotenen und des gesuchten Hefts, der Zustandsnote und beider Angaben zur Auflage (`edition_specified_snapshot`, `wanted_issue_id_snapshot`, `wanted_edition_specified_snapshot`); die Referenz auf den abgegebenen Sammlungseintrag darf beim Abschluss durch `ON DELETE SET NULL` entfallen.

**trade_completion_confirmations**

- `trade_id`, `user_id`, `confirmed_at`; der zusammengesetzte Primärschlüssel erlaubt genau eine Abschlussbestätigung je Teilnehmer.

**trade_ratings**

- `trade_id`, `rated_user_id`, `rater_id` (NULL nach Löschung des bewertenden Kontos), `reliability` und `condition_accuracy` TINYINT (1–5), `created_at`, `updated_at`; höchstens eine Bewertung je Tausch und bewerteter Person. Regeln: [Community](community.md#tauschbewertungen).

**messages**

- `id`, `sender_id` (FK users), `recipient_id` (FK users), `trade_id` (FK trades, NULL), `content` TEXT, `is_read` BOOLEAN, `created_at`

**novel_ratings**

- `novel_id` (FK novels), `user_id` (FK users), `score` TINYINT (1–5), `created_at`, `updated_at`; der zusammengesetzte Primärschlüssel erlaubt genau eine Bewertung je Mitglied und Roman.

**novel_comments**

- `id`, `novel_id` (FK novels), `user_id` (FK users), `client_comment_id` (eindeutig je Mitglied), `content` TEXT, `created_at`, `edited_at` (NULL ohne Änderung)

Beide Tabellen werden mit Konto oder Roman gelöscht. Regeln: [Community](community.md#kommentare-und-bewertungen-zu-romanen).

**content_reports**

- `id`, `reporter_id` (FK users), entweder `comment_id`, `comment_author_id` und `comment_novel_id` oder `trade_id`, `reason`, `note` (NULL nach der Entscheidung), `content_hash`, `created_at`, `outcome` ENUM('removed', 'dismissed') (NULL bei offenen Meldungen), `closed_at`, `closed_by`. `comment_id` hat bewusst keinen Fremdschlüssel, damit die Meldung einen gelöschten Kommentar überdauert. Die berechnete Spalte `open_marker` sichert höchstens eine offene Meldung je Mitglied und Inhalt.

**trade_rating_removals**

- `trade_id`, `rated_user_id`, `removed_by` (NULL nach Löschung des Admins), `removed_at`; vermerkt entfernte Bewertungen und verhindert eine neue Bewertung desselben Tauschs. Regeln: [Community](community.md#meldungen-und-moderation).

---

## 5. API-Design

Alle Endpunkte sind unter dem Präfix `/api/v1` erreichbar. Authentifizierte Endpunkte erfordern einen gültigen JWT im `HttpOnly`-Access-Cookie.

Der implementierte Vertrag wird aus denselben Handler-Registrierungen wie der Axum-Router erzeugt: [OpenAPI 3.1](openapi.json). [API-Handbuch](api.md) beschreibt Cookies, Fehler, Formate, Versionierung und Vertragstests. `python scripts/openapi.py --check` prüft den Export ohne Datenbank. `API_DOCS_ENABLED=true` aktiviert die lokal ausgelieferte Swagger UI unter `/api/v1/docs/`; standardmäßig sind Dokumentationsrouten deaktiviert.

### 5.1 Endpunkt-Übersicht

| Methode             | Pfad                                              | Auth         | Beschreibung                                                                            |
| ------------------- | ------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------- |
| **POST**            | `/api/v1/auth/register`                           | Nein         | Registrierung (E-Mail/Passwort)                                                         |
| **POST**            | `/api/v1/auth/login`                              | Nein         | Login → Access + Refresh Token                                                          |
| **POST**            | `/api/v1/auth/login/two-factor`                   | Vorgang      | Passwort-Login mit Code oder Wiederherstellungscode abschließen                         |
| **GET**             | `/api/v1/auth/options`                            | Nein         | Provider-Verfügbarkeit und aktuelle Datenschutzversion                                  |
| **POST**            | `/api/v1/auth/oauth/{provider}/start`             | Nein         | OAuth-Login/-Registrierung mit State, Browserbindung und PKCE starten                   |
| **GET**             | `/api/v1/auth/oauth/{provider}/callback`          | Nein         | Provider-Callback prüfen und Login/Registrierung abschließen                            |
| **GET/POST/DELETE** | `/api/v1/auth/oauth/link`                         | Optional/Ja  | Ausstehende explizite Kontoverknüpfung lesen, bestätigen oder abbrechen                 |
| **POST**            | `/api/v1/auth/refresh`                            | Refresh      | Token-Erneuerung                                                                        |
| **GET**             | `/api/v1/auth/me`                                 | Ja           | Aktueller Nutzer (inkl. Rolle)                                                          |
| **POST**            | `/api/v1/auth/logout`                             | Ja           | Logout (Cookies löschen)                                                                |
| **GET**             | `/api/v1/auth/verify`                             | Nein         | E-Mail-Verifizierung per Token                                                          |
| **POST**            | `/api/v1/auth/resend-verification`                | Nein         | Verifizierungs-E-Mail erneut senden                                                     |
| **POST**            | `/api/v1/auth/password-reset/request`             | Nein         | Generische Reset-Anfrage ohne Offenlegung des Kontostatus                               |
| **POST**            | `/api/v1/auth/password-reset/confirm`             | Nein         | Einmaligen Reset-Token verbrauchen und neues Passwort setzen                            |
| **POST**            | `/api/v1/auth/reauth/password`                    | Ja           | Passwort erneut prüfen und `auth_time` für sensible Aktionen erneuern                   |
| **POST**            | `/api/v1/auth/passkeys/register/start`, `/finish` | Nein         | Konto mit Passkey statt Passwort anlegen                                                |
| **POST**            | `/api/v1/auth/passkeys/login/start`, `/finish`    | Nein         | Mit Passkey anmelden, ohne vorher eine E-Mail-Adresse anzugeben                         |
| **POST**            | `/api/v1/auth/passkeys/recovery/start`, `/finish` | Link-Token   | Verlorene Passkeys durch einen neuen ersetzen                                           |
| **POST**            | `/api/v1/auth/passkeys/recovery/password`         | Link-Token   | Statt eines neuen Passkeys ein Passwort festlegen                                       |
| **POST**            | `/api/v1/auth/reauth/passkey/start`, `/finish`    | Ja           | Anmeldung mit einem eigenen Passkey bestätigen                                          |
| **GET**             | `/api/v1/me/passkeys`                             | Ja           | Eigene Passkeys mit Name, Erstellung und letzter Nutzung                                |
| **POST**            | `/api/v1/me/passkeys/start`, `/finish`            | frische Auth | Weiteren Passkey hinzufügen                                                             |
| **PATCH/DELETE**    | `/api/v1/me/passkeys/{id}`                        | Ja/frisch    | Passkey umbenennen; Entfernen verlangt eine frische Anmeldung                           |
| **POST**            | `/api/v1/me/sessions/revoke-others`               | Ja           | Alle anderen Sitzungen beenden                                                          |
| **GET**             | `/api/v1/me/two-factor`                           | Ja           | Stand des zweiten Faktors und Zahl der übrigen Wiederherstellungscodes                  |
| **POST**            | `/api/v1/me/two-factor/setup`, `/confirm`         | frische Auth | Zweiten Faktor einrichten oder ersetzen; aktiv erst nach einem gültigen Code            |
| **POST**            | `/api/v1/me/two-factor/recovery-codes`            | frische Auth | Wiederherstellungscodes ersetzen; verlangt einen gültigen Code                          |
| **POST**            | `/api/v1/me/two-factor/disable`                   | frische Auth | Zweiten Faktor abschalten; verlangt einen gültigen Code                                 |
| **GET**             | `/api/v1/me/privacy-consents`                     | Ja           | Private, versionierte Einwilligungshistorie des eigenen Kontos                          |
| **GET**             | `/api/v1/me/account-deletion/options`             | Ja           | Löschfolgen sowie verfügbare Passwort-/OAuth-Reauth-Methoden                            |
| **GET**             | `/api/v1/me/account-deletion`                     | Ja/Recovery  | Löschstatus und Ende der siebentägigen Karenzzeit                                       |
| **POST**            | `/api/v1/me/account-deletion`                     | frische Auth | Konto sofort deaktivieren und endgültige Löschung planen                                |
| **DELETE**          | `/api/v1/me/account-deletion`                     | Recovery     | Löschanforderung innerhalb der Karenzzeit widerrufen                                    |
| **GET**             | `/api/v1/series`                                  | Nein         | Alle **aktiven** Serien auflisten                                                       |
| **GET**             | `/api/v1/series/{slug}/issues`                    | Nein         | Hefte einer aktiven Serie, optional einer Auflage (paginiert); `issue_number` liefert die Seite mit diesem Heft |
| **GET**             | `/api/v1/issues/{id}`                             | Nein         | Heft-Details                                                                            |
| **GET**             | `/api/v1/novels/{id}/rating`                      | Optional     | Anzahl und Durchschnitt der Sterne, angemeldet mit eigener Bewertung                    |
| **PUT/DELETE**      | `/api/v1/me/novel-ratings/{id}`                   | Ja           | Eigene Sterne zu einem Roman speichern oder entfernen                                   |
| **GET**             | `/api/v1/novels/{id}/comments`                    | Optional     | Kommentare eines Romans, neueste zuerst (paginiert)                                     |
| **POST**            | `/api/v1/novels/{id}/comments`                    | Ja           | Kommentar idempotent anlegen                                                            |
| **PUT/DELETE**      | `/api/v1/me/novel-comments/{id}`                  | Ja           | Eigenen Kommentar ändern oder löschen                                                   |
| **POST**            | `/api/v1/novel-comments/{id}/reports`             | Ja           | Fremden Kommentar melden                                                                |
| **GET**             | `/api/v1/me/collection`                           | Ja           | Eigene Sammlung (Filter, Paginierung)                                                   |
| **POST**            | `/api/v1/me/collection`                           | Ja           | Heft zur Sammlung hinzufügen                                                            |
| **PATCH**           | `/api/v1/me/collection/{id}`                      | Ja           | Eintrag ändern (Zustand, Status, Auflage, Notizen)                                      |
| **DELETE**          | `/api/v1/me/collection/{id}`                      | Ja           | Eintrag entfernen                                                                       |
| **POST**            | `/api/v1/me/collection/{id}/photos`               | Ja           | Foto hochladen (multipart/form-data)                                                    |
| **GET**             | `/api/v1/me/collection/{id}/photos`               | Ja           | Eigene Fotos des exakten Sammlungsexemplars auflisten                                   |
| **DELETE**          | `/api/v1/me/collection/{id}/photos/{photo_id}`    | Ja           | Eigenes Foto einzeln löschen                                                            |
| **GET**             | `/api/v1/collection-photos/{photo_id}/content`    | Optional     | Foto für Eigentümer oder bei öffentlicher Sammlung ausliefern                           |
| **GET**             | `/api/v1/media/photo-policy`                      | Nein         | Nicht-sensitive Uploadgrenzen und unterstützte Bildtypen                                |
| **GET**             | `/api/v1/me/trade-offers`                         | Ja           | Eigene aktive Tauschangebote aus Einträgen mit Status `duplicate` (Filter, Paginierung) |
| **GET**             | `/api/v1/me/wanted`                               | Ja           | Eigene aktive Wunschliste (Filter, Paginierung)                                         |
| **GET**             | `/api/v1/me/wanted/candidates`                    | Ja           | Nicht vorhandene Hefte einer aktiven Serie samt Wunschstatus                            |
| **POST**            | `/api/v1/me/wanted/bulk`                          | Ja           | Bis zu 100 Hefte idempotent zur Wunschliste hinzufügen                                  |
| **DELETE**          | `/api/v1/me/wanted/{entry_id}`                    | Ja           | Eigenen Wunschlisteneintrag entfernen                                                   |
| **GET**             | `/api/v1/me/list-shares`                          | Ja           | Eigene Freigaben von Wunsch- und Tauschliste                                            |
| **PUT**             | `/api/v1/me/list-shares/{list_type}`              | Ja           | Link einer Liste (`wanted`/`trade`) schalten und sichtbare Details wählen               |
| **GET**             | `/api/v1/shared-lists/{token}`                    | Nein         | Geteilte Liste über ihren Link ansehen (paginiert)                                      |
| **GET**             | `/api/v1/me/matches`                              | Ja           | Aktive wechselseitige Matches (paginiert)                                               |
| **GET**             | `/api/v1/me/matches/{match_id}`                   | Ja           | Eigenes Match mit datenschutzsicherer Partner- und Itemprojektion                       |
| **POST**            | `/api/v1/me/matches/{match_id}/proposals`         | Ja           | Aus ausgewählten Match-Items einen Tausch und Thread erzeugen                           |
| **GET**             | `/api/v1/me/trades`                               | Ja           | Eigene offene oder geschlossene Tausche (`scope=open/closed`)                           |
| **GET**             | `/api/v1/me/trades/{trade_id}`                    | Ja           | Tausch-Snapshot einschließlich Thread-ID                                                |
| **POST**            | `/api/v1/me/trades/{trade_id}/accept`             | Ja           | Vorschlag als Empfänger annehmen                                                        |
| **POST**            | `/api/v1/me/trades/{trade_id}/complete`           | Ja           | Erhalt bestätigen; zweite Bestätigung überträgt die Sammlung atomar                     |
| **POST**            | `/api/v1/me/trades/{trade_id}/cancel`             | Ja           | Offenen Tausch als Teilnehmer abbrechen, solange niemand den Erhalt bestätigt hat       |
| **PUT/DELETE**      | `/api/v1/me/trades/{trade_id}/rating`             | Ja           | Eigene Bewertung des Tauschpartners speichern oder zurückziehen                         |
| **POST**            | `/api/v1/me/trades/{trade_id}/rating/reports`     | Ja           | Erhaltene Bewertung melden                                                              |
| **GET**             | `/api/v1/me/messages`                             | Ja           | Thread-Inbox mit Vorschau und Ungelesen-Zähler                                          |
| **GET/POST**        | `/api/v1/me/messages/{thread_id}`                 | Ja           | Nachrichten lesen oder idempotent senden                                                |
| **PATCH**           | `/api/v1/me/messages/{thread_id}/read`            | Ja           | Empfangene Nachrichten bis zu einer ID gelesen markieren                                |
| **GET**             | `/api/v1/me/notifications`                        | Ja           | Eigene Benachrichtigungen, optional nur ungelesene                                      |
| **GET**             | `/api/v1/me/notifications/unread-count`           | Ja           | Anzahl ungelesener Benachrichtigungen                                                   |
| **PATCH**           | `/api/v1/me/notifications/{notification_id}/read` | Ja           | Einzelne Benachrichtigung gelesen markieren                                             |
| **POST**            | `/api/v1/me/notifications/read-all`               | Ja           | Alle eigenen Benachrichtigungen gelesen markieren                                       |
| **GET**             | `/api/v1/me/collection/stats`                     | Ja           | Sammlungsstatistiken (Gesamt, pro Serie, Doppelte, Gesuchte)                            |
| **GET**             | `/api/v1/me/reading-status`                       | Ja           | IDs der eigenen gelesenen Romane, optional je Serie (`series_slug`)                     |
| **GET/PUT**         | `/api/v1/me/reading-status/{novel_id}`            | Ja           | Eigenen Lesestatus eines Romans lesen oder setzen (`read`/`unread`)                     |
| **GET**             | `/api/v1/me/reading-progress`                     | Ja           | Lesefortschritt aller aktiven Serien                                                    |
| **GET**             | `/api/v1/me/activity`                             | Ja           | Letzte Aktivitäten des Nutzers (Timeline)                                               |
| **GET**             | `/api/v1/me/profile`                              | Ja           | Eigenes Profil + Sichtbarkeitseinstellungen                                             |
| **PATCH**           | `/api/v1/me/profile`                              | Ja           | Eigenen Anzeigenamen und optionalen Standort ändern                                     |
| **POST**            | `/api/v1/me/profile/avatar`                       | Ja           | Eigenen Avatar validieren, normalisieren und hochladen/ersetzen                         |
| **DELETE**          | `/api/v1/me/profile/avatar`                       | Ja           | Eigenen Avatar samt wiederholbarer Dateibereinigung entfernen                           |
| **PATCH**           | `/api/v1/me/profile/visibility`                   | Ja           | Profil- und Sammlungssichtbarkeit ändern                                                |
| **GET**             | `/api/v1/users/{user_id}/profile`                 | Nein         | Öffentliches Profil (wenn freigegeben)                                                  |
| **GET**             | `/api/v1/users/{user_id}/avatar`                  | Optional     | Avatar für Eigentümer oder bei öffentlichem Profil ausliefern                           |
| **GET**             | `/api/v1/users/{user_id}/collection`              | Nein         | Öffentliche Sammlung einschließlich Notizen (wenn freigegeben)                          |
| **GET**             | `/api/v1/users/{user_id}/collection/stats`        | Nein         | Profilstatistik, wenn Profil und Sammlung öffentlich sind                               |
| **GET**             | `/api/v1/users`                                   | Nein         | Mitglieder mit öffentlichem Profil und öffentlicher Sammlung (`q`, `sort`, paginiert)   |
| **GET**             | `/api/v1/community/statistics`                    | Nein         | Summen, beliebte Serien, gesuchte Hefte und aktive Tauschpartner                        |
| **POST**            | `/api/v1/feedback`                                | Optional     | Feedback an alle aktiven Admins senden                                                  |

#### 5.1.1 Admin-Endpunkte

Alle Admin-Endpunkte erfordern einen authentifizierten Nutzer mit der Rolle `admin`. Bei fehlendem Admin-Recht wird HTTP 403 (Forbidden) zurückgegeben.

| Methode  | Pfad                                       | Auth  | Beschreibung                                                                                    |
| -------- | ------------------------------------------ | ----- | ----------------------------------------------------------------------------------------------- |
| **GET**  | `/api/v1/admin/series`                     | Admin | Alle Serien (inkl. inaktive) auflisten                                                          |
| **POST** | `/api/v1/admin/series/{slug}/activate`     | Admin | Kompatibilitätsroute; verweigert eine ungeprüfte Aktivierung mit `review_required`              |
| **POST** | `/api/v1/admin/series/{slug}/deactivate`   | Admin | Serie ausblenden und append-only Auditereignis schreiben                                        |
| **POST** | `/api/v1/admin/series/{slug}/editions/{edition_key}/deactivate` | Admin | Weitere Auflage ausblenden; die Hauptauflage nur zusammen mit der Serie (`main_edition`) |
| **GET**  | `/api/v1/admin/adapters`                   | Admin | Verfügbare Import-Adapter einschließlich Quellenart auflisten                                   |
| **POST** | `/api/v1/admin/import`                     | Admin | Vollscan anlegen (`{ "adapter": "maddrax" }`) → HTTP 202 mit Job                                |
| **GET**  | `/api/v1/admin/import/{id}`                | Admin | Import-Job-Status & Fortschritt abfragen                                                        |
| **POST** | `/api/v1/admin/import/{id}/cancel`         | Admin | Persistenten Abbruch für einen aktiven Job anfordern                                            |
| **POST** | `/api/v1/admin/import/{id}/retry`          | Admin | Verknüpften neuen Vollscan für einen fehlgeschlagenen oder abgebrochenen Job anlegen            |
| **GET**  | `/api/v1/admin/import/{id}/errors`         | Admin | Persistierte Fehlerkontexte paginiert lesen                                                     |
| **GET**  | `/api/v1/admin/import/{id}/review/summary` | Admin | Laufbezogene Ergebnis-, Risiko-, Referenz- und Freigabeauswertung lesen                         |
| **GET**  | `/api/v1/admin/import/{id}/review/items`   | Admin | Persistierte Ergebnisse des konkreten Laufs paginiert suchen und filtern                        |
| **POST** | `/api/v1/admin/import/{id}/activate`       | Admin | Geprüften, aktuellen und vollständigen Lauf atomar freigeben; Warnungen müssen quittiert werden |
| **POST** | `/api/v1/admin/import/{id}/editions/{edition_key}/activate` | Admin | Weitere Auflage einer aktiven Serie nach denselben Regeln freigeben |
| **GET**  | `/api/v1/admin/import/{id}/series-issues`  | Admin | Aktuellen Serienbestand paginiert lesen (Legacy-/Diagnoseendpunkt, nicht freigaberelevant)      |
| **GET**  | `/api/v1/admin/import/history`             | Admin | Import-Historie aller Jobs                                                                      |
| **GET**  | `/api/v1/admin/account-erasure-jobs`       | Admin | Nur technische Stati offener oder fehlgeschlagener Kontolöschjobs                               |
| **DELETE** | `/api/v1/admin/novel-comments/{id}`      | Admin | Fremden Kommentar endgültig entfernen                                                           |
| **GET**  | `/api/v1/admin/warnings`                   | Admin | Fehlende Einstellungen, nicht zugestelltes Feedback und Serien mit unvollständiger Quelle       |
| **POST** | `/api/v1/admin/feedback-deliveries/{id}/retry` | Admin | Fehlgeschlagene Feedback-Mail erneut einreihen                                              |
| **GET**  | `/api/v1/admin/reports`                        | Admin | Offene Meldungen zu Kommentaren und Tauschbewertungen                                       |
| **POST** | `/api/v1/admin/reports/{id}/remove-content`    | Admin | Gemeldeten Inhalt entfernen und Meldungen schließen                                         |
| **POST** | `/api/v1/admin/reports/{id}/dismiss`           | Admin | Meldungen zum Inhalt zurückweisen                                                           |
| **GET**  | `/api/v1/admin/trades`                         | Admin | Tausche mit nur einer Bestätigung, ohne Nachrichten                                         |
| **POST** | `/api/v1/admin/trades/{id}/cancel`             | Admin | Tausch mit nur einer Bestätigung abbrechen                                                  |

Veröffentlichungsereignisse bleiben als append-only Historie erhalten: Serien mit vorhandenen Auditereignissen können nicht gelöscht werden. Wird ein Benutzerkonto gelöscht, wird lediglich der Akteursbezug des Ereignisses entfernt; die historische Freigabeentscheidung selbst bleibt bestehen.

### 5.2 Abgeleiteter Status "Fehlend" (missing)

Der Status `missing` wird **nicht** in der Datenbank gespeichert. Er ist ein abgeleiteter (virtueller) Status, der sich aus der Differenz zwischen der Gesamtmenge der Hefte der Hauptauflage einer Serie (`issues`-Tabelle) und den Sammlungseinträgen des Nutzers (`collection_entries`-Tabelle) ergibt.

**Berechnung:** Ein Heft der Hauptauflage gilt als `missing`, solange die Sammlungseinträge des Nutzers nicht alle seine Romane enthalten. Einträge aller Auflagen und jedes Status zählen. Wer den Roman als Nachdruck besitzt, dem fehlt er also nicht.

Mit dem Parameter `edition` gilt eine strengere Regel für die Hefte dieser Auflage: Ein Heft fehlt, solange es weder ein Exemplar gibt, das sicher zu ihm gehört, noch einen Wunsch, den ein solches Exemplar erfüllen würde. Exemplare anderer oder unbekannter Auflage zählen dabei nicht. Die Offline-Ansicht rechnet genauso.

**API-Verhalten bei `GET /api/v1/me/collection?status=missing`:**

Wird der Filter `status=missing` angefragt, vergleicht das Backend die Romane der Hefte (gefiltert nach Serie und Hauptauflage) über `issue_novels` mit den Sammlungseinträgen des Nutzers und liefert nur Hefte zurück, die diese **nicht** vollständig abdecken. Die Response enthält dann Issue-Objekte ohne `collection_entry`-Daten.

**API-Verhalten bei `GET /api/v1/series/{slug}/issues` (authentifiziert):**

Wenn ein authentifizierter Nutzer die Heftliste einer Serie abruft, reichert das Backend die Response optional mit dem Sammlungsstatus pro Heft an (owned/duplicate/wanted/null). Hefte mit `null`-Status gelten im Frontend als `missing`.

#### 5.2.1 Zählregeln für Sammlungsstatistiken

Die Statistik trennt physische Exemplare von logischen Ausgaben:

- `total_physical_owned` zählt jeden Sammlungseintrag mit Status `owned` oder `duplicate`.
  Mehrere physische Exemplare derselben Ausgabe werden mehrfach gezählt; `wanted` zählt nicht.
- `total_owned` und `series_stats[].owned_count` zählen Hefte der Hauptauflage, deren Romane in
  irgendeiner Auflage mit Status `owned` oder `duplicate` vorhanden sind. Dadurch erhöhen Doppelexemplare
  oder Nachdrucke den Serienfortschritt nicht mehrfach. Romane, die in der Hauptauflage fehlen, zählen nur
  als Exemplar.
- `series_stats[].editions` nennt bei Serien mit mehreren aktiven Auflagen jede, von der mindestens ein Exemplar
  vorhanden ist. `owned_count` zählt dort nur Hefte, deren Auflage feststeht. Exemplare unbekannter Auflage
  erhöhen allein den Serienfortschritt; ihre Zahl steht in `unknown_edition_copies`.
- Ein Prozentwert wird nur bei einer bekannten positiven Gesamtzahl ausgegeben und auf höchstens
  100 Prozent begrenzt. Bei unbekannter Gesamtzahl bleiben Nenner und Prozentwert `null`.
- Die eigene Statistik ist immer authentifiziert abrufbar. Die Profilstatistik ist öffentlich nur
  verfügbar, wenn `profile_public` und `collection_public` gesetzt sind. Der direkte öffentliche
  Sammlungslink folgt weiterhin ausschließlich `collection_public`.

Der Browser verkleinert große Fotos vor dem Hochladen (`lib/media/prepare-photo.ts`): Hat ein Bild mehr
als `max_edge` Pixel Kantenlänge oder mehr als `max_upload_bytes`, wird daraus ein JPEG mit höchstens
`max_edge` Pixeln und Qualität 0,9. Beide Grenzen liefert `/api/v1/media/photo-policy`. Kann der Browser
eine Datei nicht lesen, sendet er sie unverändert. Der Server prüft und normalisiert in jedem Fall selbst.

Avatar-Uploads verwenden dieselbe inhaltsbasierte JPEG-/PNG-/WebP-Prüfung und Normalisierung wie
Sammlungsfotos. API-Antworten enthalten nur die kontrollierte URL
`/api/v1/users/{user_id}/avatar`; der Storage Key bleibt intern. Beim Ersetzen oder Löschen wird
der alte Key über `media_deletion_jobs` wiederholbar bereinigt. Die Storage-Reconciliation
berücksichtigt sowohl Sammlungsfotos als auch aktive Avatare.

#### 5.2.2 Zählregeln für den Lesefortschritt

- `read_count` zählt unterschiedliche als gelesen markierte Romane der Hauptauflage, gleich in welcher Auflage
  sie gelesen wurden. Besitz, Doppelexemplare und Wunschliste haben keinen Einfluss.
- `published_count` zählt die Romane in Heften der Hauptauflage, deren Erscheinungsdatum heute (Europe/Berlin) oder
  früher liegt. Angekündigte Hefte zählen ab ihrem Erscheinungstag. Hefte ohne bekanntes Datum
  gelten als erschienen, weil die Importe angekündigte Hefte bereits ausschließen.
- Zähler und Nenner verwenden dieselben Romane. Romane, die nur in einer weiteren Auflage stehen, zählen
  nicht. Ohne erschienene Romane ist `progress_percent`
  `null`; die Oberfläche erklärt den Zustand.
- Nur aktive Serien erscheinen. Wird eine Serie ausgeblendet, bleibt der gespeicherte Lesestatus
  erhalten.
- Der Lesestatus ist privat: Öffentliche Profile und deren Statistiken enthalten ihn nicht. Er
  benötigt eine Verbindung und ist nicht Teil des Offline-Snapshots.

### 5.3 Abgeleitete Tausch- und Wunschlisten

Tauschangebote und Wünsche verwenden `collection_entries` als einzige Datenquelle. Ein Eintrag mit Status `duplicate` ist automatisch ein aktives Angebot; `wanted` ist automatisch ein aktiver Wunsch. Statuswechsel und Löschungen benötigen daher weder Synchronisationsjobs noch zusätzliche Listentabellen.

Neue Wünsche werden ohne Zustandsbewertung gespeichert, weil noch kein physisches Exemplar vorliegt. Beim Wechsel eines solchen Eintrags auf `owned` oder `duplicate` muss die Anfrage einen gültigen Zustand Z0–Z4 enthalten. Ein vorhandener Zustand sowie Notizen und Fotos bleiben bei Statuswechseln erhalten.

Bei Serien mit mehreren aktiven Auflagen legt `edition_specified` fest, wie genau ein Eintrag ist:

| Status | `TRUE` | `FALSE` |
| --- | --- | --- |
| `owned`, `duplicate` | Auflage bekannt | Auflage unbekannt |
| `wanted` | nur diese Auflage | jede Auflage |

- Ohne Angabe gilt `TRUE` für Exemplare und `FALSE` für neue Wünsche. Hat die Serie nur eine aktive Auflage, setzt der Server immer `TRUE`.
- Bei `FALSE` verweist der Eintrag auf das Heft der Hauptauflage mit denselben Romanen, sonst auf das der niedrigsten Auflage.
- Die erste Freigabe einer weiteren Auflage setzt alle Wünsche der Serie auf `FALSE`, weil bis dahin niemand wählen konnte. Exemplare behalten ihre Angabe. Offene Tausche übernehmen die Änderung in ihren Snapshot und bleiben gültig.
- Ein anderes Heft im `PATCH` ordnet das Exemplar einer anderen Auflage zu. Beide Hefte brauchen einen gemeinsamen Roman, sonst antwortet die API mit `400 edition_without_common_novel`. Zustand, Notizen und Fotos bleiben, die Exemplarnummer wird die kleinste freie des neuen Hefts.

Die Kandidatenabfrage verlangt `series_slug`, berücksichtigt nur Hefte der Hauptauflage aktiver Serien und schließt Romane aus, die in irgendeiner Auflage vorhanden sind. Mit `edition` liefert sie die Hefte dieser Auflage, von denen kein sicheres Exemplar vorhanden ist. Bereits gesuchte Hefte bleiben mit `is_wanted = true` sichtbar. Die Bulk-Anlage dedupliziert höchstens 100 positive Heft-IDs, sperrt Hefte in stabiler Reihenfolge und meldet pro ID `created`, `unchanged` oder `rejected`. Diese Listenendpunkte sind privat.

#### 5.3.1 Öffentliche Links

Wunschliste und Tauschliste lassen sich unabhängig voneinander über `/shared/{token}` teilen. Beide Freigaben sind standardmäßig aus.

- Der Link enthält ein zufälliges Token und keine Konto-ID. Unbekannte, abgeschaltete und fehlerhafte Links sowie Links deaktivierter Konten liefern dieselbe `404`-Antwort. Aus einem Link lässt sich keine andere Ressource ableiten.
- Die Liste wird bei jedem Aufruf live aus `collection_entries` gelesen und mit `Cache-Control: no-store` ausgeliefert. Statuswechsel, Löschungen und ausgeblendete Serien wirken dadurch sofort. Durch einen angenommenen Tausch reservierte Einträge erscheinen nicht.
- Öffentlich sind Serie, Nummer, Titel, Cover und Anzahl gleicher Einträge. Auflage und Zustand erscheinen nur nach ausdrücklicher Wahl. Die Wunschliste zeigt nie einen Zustand, weil er wie eine Anforderung wirken würde.
- Der Anzeigename mit Profillink erscheint nur bei öffentlichem Profil. Notizen, Fotos, E-Mail-Adresse, Exemplarnummern und interne Eintrags-IDs sind nie enthalten.

Ein angenommener Tausch wird erst nach Bestätigung beider Teilnehmer abgeschlossen. Nach der ersten Bestätigung können die Teilnehmer ihn nicht mehr abbrechen, sondern nur noch Admins; Einzelheiten stehen unter [Wenn die zweite Bestätigung ausbleibt](trading.md#wenn-die-zweite-bestätigung-ausbleibt). Die zweite Bestätigung validiert die reservierten Sammlungseinträge gegen die unveränderlichen Item-Snapshots und überträgt beide Richtungen innerhalb derselben Transaktion. Empfangene Exemplare werden `owned`; persönliche Absendernotizen und -fotos wechseln nicht den Besitzer. Abgeschlossene und abgebrochene Tausche sind über `scope=closed` weiterhin mit ihrem Nachrichten-Thread abrufbar.

### 5.4 Authentifizierung

Die Authentifizierung basiert auf einem JWT-Paar:

- **Access Token:** Kurzlebig (15 Minuten), wird als httpOnly-Cookie gespeichert. Enthält user_id, display_name und role als Claims.
- **Refresh Token:** Langlebig (30 Tage), wird als httpOnly-Cookie gespeichert. Dient ausschließlich zur Erneuerung des Access Tokens. Der Zeitpunkt der letzten echten Credential-Prüfung wird bei einem Refresh nicht erneuert.
- **Erneuerung in der Oberfläche:** Alle API-Anfragen laufen über `apiFetch` in `frontend/src/lib/api/session.ts`. Meldet der Server `SESSION_REQUIRED`, erneuert die App die Sitzung einmal für alle wartenden Anfragen und wiederholt sie. Eine Web-Locks-Sperre lässt Erneuerung und Abmeldung über alle Tabs hinweg nacheinander laufen. Lehnt der Server die Erneuerung ab, gilt der Nutzer als abgemeldet. Nach einer Abmeldung oder einem Kontowechsel wird nichts wiederholt.
- **Sofortiger Session-Widerruf:** Access-Tokens enthalten `session_version` und `auth_time`. Jede authentifizierte Anfrage gleicht Version und aktiven Kontostatus mit MariaDB ab; eine Löschanforderung sperrt dadurch auch bereits ausgestellte Tokens sofort. Eine neue Sitzung entsteht nur, wenn die Version seit der Prüfung der Anmeldung unverändert ist.
- **Rollenwechsel:** Bereits ausgestellte Access Tokens behalten ihre Rolle bis zum Ablauf. Ein Refresh liest die aktuelle Rolle aus MariaDB und stellt danach einen Token mit der neuen Rolle aus.
- **Rückkehr nach der Anmeldung:** Geschützte Seiten leiten Besucher zu `/login?return_to=…` um und nennen
  darin ihren Pfad samt Parametern. Danach öffnet LILLY diese Seite, auch nach dem zweiten Faktor, einem
  Passkey oder dem Umweg über `/register`. `safeReturnPath` in `frontend/src/lib/utils/sign-in-return.ts`
  erlaubt nur Pfade innerhalb von LILLY, außer `/login`, `/register`, `/api` und `/media`; alles andere führt
  zur Startseite. Google und GitHub kehren immer zu `/` oder `/oauth/link` zurück. Deshalb merkt sich der
  Tab das Ziel so lange im `sessionStorage` und prüft es beim Lesen erneut. Nach dem Abmelden gibt es kein
  Ziel, auch nicht in anderen Tabs oder über „Zurück“: Die Seite gehörte dem vorigen Mitglied. Wer danach
  eine Adresse neu öffnet, kehrt wieder dorthin zurück.
- **OAuth2 Flow:** Authorization Code Flow mit PKCE S256, zufälligem State und zusätzlicher
  HttpOnly-Browserbindung für Google und GitHub. Vorgänge sind zehn Minuten gültig und einmalig.
  Nur verifizierte Provider-E-Mails und stabile Subjects werden akzeptiert; Zugriffstoken bleiben
  flüchtig. Ein E-Mail-Treffer verknüpft niemals automatisch, sondern erfordert Login am passenden
  Bestandskonto und einen ausdrücklichen Bestätigungs-POST.
- **Passkeys:** Siehe [Passkeys](#541-passkeys).
- **Zweiter Faktor:** Freiwillig für die Anmeldung mit Passwort, siehe [Zweiter Faktor](#542-zweiter-faktor).
- **Datenschutz-Einwilligung:** Passwort-, OAuth- und Passkey-Registrierung speichern Policy-Version,
  Zeitpunkt und Registrierungsweg atomar mit dem Konto. Eine zwischen Anzeige und Abschluss
  geänderte Version wird mit `PRIVACY_POLICY_CHANGED` zurückgewiesen.
- **Passwort-Hashing:** argon2id (Version 0x13) mit explizit konfigurierten Parametern
  m=19456 KiB, t=2, p=1 (OWASP-Mindestprofil, in `backend/src/auth/password.rs`). Das Salt erzeugt
  die Argon2-Implementierung pro Hash. Registrierung, Passwort-Reset und Login nutzen denselben
  Service. **Upgrade-Policy:** Nach einem erfolgreichen Login wird ein Hash, dessen Algorithmus,
  Version oder Parameter von der aktuellen Konfiguration abweicht, transparent neu berechnet und
  nur ersetzt, wenn der gespeicherte Hash unverändert ist (kein Überschreiben eines parallelen
  Resets). Ein fehlgeschlagenes Upgrade blockiert den Login nicht und wird beim nächsten Login
  wiederholt. Klartext-Passwörter werden weder gespeichert noch geloggt.
- **Passwort-Wiederherstellung:** Ein 256-Bit-Token wird ausschließlich als SHA-256-Hash
  gespeichert und ist standardmäßig 60 Minuten gültig. Nur das jüngste Token eines verifizierten
  Passwortkontos ist aktiv. Ein erfolgreicher Reset setzt das Passwort, widerruft alle
  Refresh-Sessions, erhöht `session_version` und verwirft offene Passkey-Vorgänge in derselben
  Transaktion. Damit enden auch bereits ausgestellte Access-Tokens sofort. Passkeys bleiben gültig;
  die Anmeldeseite weist nach dem Reset darauf hin, sie zu prüfen.
- **Kontolöschung:** Die Anforderung benötigt eine höchstens zehn Minuten alte Authentifizierung mit Passwort, Google, GitHub oder Passkey. Das Konto wird sofort deaktiviert, kann sieben Tage über einen eingeschränkten Recovery-Zugang reaktiviert werden und wird danach durch einen retry-fähigen Worker gelöscht beziehungsweise in gemeinsamer Tauschhistorie anonymisiert.

#### 5.4.1 Passkeys

`services/webauthn.rs` kapselt die Bibliothek `webauthn-rs`, die Protokoll, CBOR/COSE und
Signaturen prüft. `services/passkeys.rs` enthält die Abläufe und Regeln von LILLY.

- **Relying Party:** ID, Name und Origins stammen ausschließlich aus `WEBAUTHN_RP_ID`,
  `WEBAUTHN_RP_NAME` und `WEBAUTHN_ALLOWED_ORIGINS`, nie aus `Host`- oder Forwarding-Headern. Der
  Start bricht bei widersprüchlichen Werten, Platzhaltern, IP-Adressen und Origins ohne HTTPS ab.
  Erlaubt sind nur Origins, die LILLY auch ausliefert. Fehlen ID und Origins, sind Passkeys
  abgeschaltet und alle anderen Anmeldewege bleiben nutzbar. Nur `http://localhost` funktioniert ohne
  Einstellung.
- **Vorgänge:** Jeder Vorgang besteht aus `start` und `finish`, gilt zehn Minuten und genau einmal.
  Er ist an seine Art und über das HttpOnly-Cookie `passkey_ceremony` an den Browser gebunden,
  beim Hinzufügen und Bestätigen zusätzlich an Konto und `session_version`. `finish` verbraucht ihn
  atomar vor der Prüfung. Nur `finish` ändert Konten, Passkeys oder Sitzungen. Mehrere Tabs dürfen
  gleichzeitig eigene Vorgänge haben. Wiederholt ein Browser eine bereits erfolgreiche
  Registrierung mit demselben Passkey, bleibt das folgenlos.
- **Prüfung:** Verlangt werden Typ, Challenge, exakter Origin, RP-ID-Hash, Anwesenheit und
  Nutzerprüfung (PIN, Muster oder Biometrie am Gerät). Neue Passkeys müssen auffindbar sein und ES256
  oder RS256 verwenden. Binärwerte werden nur als Base64url ohne Auffüllzeichen angenommen; Anfragen
  sind auf 64 KiB begrenzt, dazu kommen Grenzen je Feld.
- **Geräte:** Die Attestierung steht auf `none`. LILLY verlangt weder Hersteller noch Modell.
  Synchronisierte Passkeys, Sicherheitsschlüssel und die Anmeldung über ein zweites Gerät sind
  gleichwertig.
- **Registrierung:** Die Antwort ist für neue und vergebene Adressen gleich. Zu einem bestehenden Konto
  wird nie ein Passkey ergänzt; das geht nur angemeldet unter `/account/security`. Das Konto entsteht erst
  mit dem geprüften Passkey, zusammen mit der Einwilligung, und muss die E-Mail-Adresse bestätigen.
- **Anmeldung:** Das Konto ergibt sich aus Credential-ID und User-Handle der geprüften Antwort. Danach
  gelten dieselben Kontoprüfungen und dieselbe Sitzungsausgabe wie beim Passwort. Unterstützt der Browser
  es, bietet das E-Mail-Feld Passkeys als Autofill an.
- **Signaturzähler:** Steigt ein bereits positiver Zähler nicht an, wird diese Anmeldung abgelehnt, als
  `passkey_counter_anomaly` vermerkt und protokolliert. Konto und Passkey werden nicht gesperrt; andere
  Anmeldewege bleiben offen. Zähler, die dauerhaft null sind, sind bei synchronisierten Passkeys üblich
  und kein Fehler.
- **Verwaltung:** Ein Konto kann 20 Passkeys haben. Hinzufügen und Entfernen verlangen eine höchstens
  zehn Minuten alte Authentifizierung. Ohne Passwort und OAuth-Verknüpfung bleibt der letzte Passkey
  erhalten. Entfernte Passkeys sind sofort ungültig, auch für bereits begonnene Vorgänge.
- **Wiederherstellung:** `/forgot-password` antwortet immer gleich. Konten mit Passwort erhalten den Link
  zum Zurücksetzen; bestätigte Konten mit Passkey und ohne Passwort einen Link nach `/recover-account`.
  Dieser Link gilt einmal und so lange wie ein Reset-Link (`PASSWORD_RESET_TTL_SECONDS`). Er meldet nicht
  an, sondern erlaubt nur einen neuen Passkey oder ein Passwort. Danach enden alle Sitzungen und offenen
  Vorgänge. Bisherige Passkeys werden auf Wunsch entfernt; das ist vorausgewählt. Die Wiederherstellung
  ist so sicher wie das E-Mail-Postfach und damit schwächer gegen Phishing geschützt als ein Passkey.
- **Hinweise und Ereignisse:** Nach Hinzufügen, Entfernen und Wiederherstellen erhält die Person eine
  E-Mail. `security_events` hält diese Aktionen, beendete Sitzungen, angeforderte Links und
  Zähler-Auffälligkeiten 180 Tage fest.
- **Bereinigung:** Ein Hintergrundlauf entfernt alle zehn Minuten abgelaufene Vorgänge, Links und
  Ereignisse. Protokolle nennen nur die Art des Vorgangs und die Fehlerkategorie.

#### 5.4.2 Zweiter Faktor

Konten mit Passwort können freiwillig einen zweiten Faktor einrichten. `auth/totp.rs` berechnet und
prüft die Codes, `services/two_factor.rs` enthält Abläufe und Regeln.

- **Verfahren:** Zeitbasierte Codes nach RFC 6238 mit sechs Ziffern, 30 Sekunden und SHA-1, wie sie
  übliche Authenticator-Apps erwarten. Ein Zeitschritt davor und danach gleicht Uhren aus. Jeder Code
  gilt höchstens einmal.
- **Geltung:** Der Code wird nach dem Passwort verlangt, bei der Anmeldung und bei der Bestätigung
  einer frischen Anmeldung mit Passwort. Passkeys prüfen die Person bereits am Gerät; für Google und
  GitHub gelten deren eigene Verfahren. Beide Wege fragen keinen Code ab.
- **Einrichtung:** Das Geheimnis erscheint als QR-Code und als Text, ohne einen fremden Dienst. Aktiv
  wird es erst mit einem gültigen Code. Bis dahin gilt ein vorhandener zweiter Faktor weiter.
- **Anmeldung:** Nach dem richtigen Passwort entsteht noch keine Sitzung, sondern ein Vorgang mit zehn
  Minuten Laufzeit. Das HttpOnly-Cookie `two_factor_challenge` bindet ihn an den Browser. Nach fünf
  falschen Codes ist das Passwort erneut nötig. Ein gültiger Code verbraucht den Vorgang.
- **Wiederherstellungscodes:** Zehn Codes mit je 80 Bit Zufall, einmal angezeigt, einmal verwendbar.
  Nach der Verwendung eines Codes erhält die Person eine E-Mail.
- **Ändern und Abschalten:** Ersetzen, neue Wiederherstellungscodes und Abschalten verlangen eine höchstens
  zehn Minuten alte Authentifizierung und einen gültigen Code. Alle diese Änderungen werden per E-Mail
  gemeldet.
- **Speicherung:** Der Schlüssel für die Geheimnisse wird aus `JWT_SECRET` abgeleitet. Nach einem
  Wechsel dieses Werts sind Codes aus der App ungültig; Wiederherstellungscodes gelten weiter.
- **Grenzen:** Alle Wege, die einen Code prüfen, teilen sich `RATE_LIMIT_TWO_FACTOR` je Konto.
  `security_events` hält Einrichtung, Ersatz, Abschaltung, neue und verwendete
  Wiederherstellungscodes sowie falsche Codes 180 Tage fest, nie den Code selbst.
- **Passwort-Reset:** Er schaltet den zweiten Faktor nicht ab, damit der Zugriff auf das Postfach allein
  nicht genügt. Wer App und Wiederherstellungscodes verliert, kommt nur über einen eingerichteten
  Passkey, Google oder GitHub in das Konto und kann den zweiten Faktor auch dann nicht selbst
  abschalten.
- **Zurücksetzen durch den Betrieb:** `lilly-backend admin reset-two-factor --email …` entfernt auf dem
  Server für genau ein Konto Geheimnis, begonnene Einrichtungen, Wiederherstellungscodes und offene
  Anmeldungen und beendet alle Sitzungen. Passwort, Passkeys, Google und GitHub bleiben. Das Mitglied
  erhält eine E-Mail, `security_events` vermerkt `two_factor_reset_by_operator`. Einen Weg über
  Oberfläche oder API gibt es bewusst nicht, auch nicht für Admins: Ein übernommenes Admin-Konto
  könnte sonst fremde Konten schwächen. Vorher ist die Identität zu prüfen, siehe
  [Betriebshandbuch](server-deployment.md#reset-a-lost-second-factor).

### 5.5 Feedback

`services/feedback.rs` nimmt Meldungen aus dem Dialog entgegen, den das globale Layout auf jeder Seite
anbietet, und stellt sie per E-Mail zu.

- **Empfänger:** Zum Zeitpunkt der Meldung alle aktiven Konten mit der Rolle `admin` und bestätigter
  E-Mail-Adresse, jede Person mit einer eigenen E-Mail. Admins ohne bestätigte Adresse werden
  übersprungen und im Protokoll als Warnung mit ihrer Konto-ID genannt. Gibt es keinen Empfänger,
  antwortet die API mit `FEEDBACK_UNAVAILABLE` und speichert nichts.
- **Inhalt:** Text bis 4.000 Zeichen, optionale Kategorie, Eingangszeit, Routenmuster wie
  `/series/[slug]`, App-Version und ob die Person angemeldet war. Konkrete Adressen, Suchbegriffe und
  Kennungen werden nicht übertragen. Eine Antwortadresse enthält die E-Mail nur, wenn die Person sie
  freigibt.
- **Zustellung:** Meldung und Zustellungen werden in einer Transaktion gespeichert, danach antwortet die
  API mit `202`. Der Versand läuft im Hintergrund. Vorübergehende Fehler werden nach 1, 5, 30, 120 und
  480 Minuten wiederholt, auch nach einem Neustart. Dauerhafte Fehler und aufgebrauchte Versuche
  erscheinen unter `/admin/warnings` und lassen sich dort erneut anstoßen.
- **Keine Dubletten:** Eine wiederholte Anfrage mit derselben `submission_id` ändert nichts. Jede Zustellung
  wird vor dem Versand für fünf Minuten reserviert, und ein neuer Versuch behält die `Message-ID`.
  Bricht das Backend genau zwischen Annahme durch den Mailserver und Vermerk ab, kann eine
  E-Mail doppelt ankommen; Mailprogramme erkennen sie an der Kennung.
- **Schutz:** Betreff und Kopfzeilen bestehen aus festen Texten, der HTML-Teil wird maskiert,
  Steuerzeichen werden entfernt. Dazu kommen Origin-Prüfung, ein verstecktes Feld gegen automatische
  Meldungen und `RATE_LIMIT_FEEDBACK` je Konto oder Client. Protokolle nennen nur Kennungen und
  Fehlerarten.
- **Aufbewahrung:** Text und Antwortangaben werden nach der letzten erfolgreichen Zustellung gelöscht,
  spätestens nach 14 Tagen. Die Zustellvermerke folgen nach 30 Tagen.

### 5.6 Vom Fehler zur Meldung

Die API spricht Englisch mit Entwicklern, die Oberfläche Deutsch mit Mitgliedern. Verbunden sind beide
nur durch einen stabilen Code:

1. **Backend:** Jede Fehlerantwort enthält `code` und einen englischen Text `error`. Die Liste aller
   Codes steht in `backend/src/error_codes.rs`. Fehler ohne eigenen Code tragen den allgemeinen Code
   ihres Status, etwa `not_found`.
2. **API-Client:** Die Module in `frontend/src/lib/api/` machen aus einer Fehlerantwort einen `ApiError`
   mit Status, Code, abgelehnten Feldern und Wartezeit. Den englischen Text verwerfen sie.
3. **Meldung:** `errorMessage(cause, satz)` aus `lib/errors/` liefert den deutschen Text. Kennt
   `messages.ts` den Code, gilt dessen Text. Sonst nennt die Seite, was nicht ging, und der Status oder
   eine fehlende Verbindung bestimmt den nächsten Schritt. Texte aus dem Frontend selbst sind
   `UserError` und erscheinen unverändert.
4. **Anzeige:** `ActionMessage` am Knopf oder `PageNotice` anstelle des Inhalts, siehe
   [UI/UX-Konzept](uxdesign.md#74-meldungen).

Drei Wächter halten den Weg geschlossen:

- **Vertrag:** `openapi.json` zählt alle Codes am Schema `ApiError` auf. Ein Code, der nicht auf der
  Liste steht, bricht in Tests und Entwicklung ab. `scripts/openapi.py --check` bemerkt, wenn der
  Vertrag nicht mehr zur Liste passt.
- **Übersetzung:** `tests/errors.test.ts` vergleicht die Aufzählung mit `messages.ts`. Ein neuer Code
  ohne deutschen Text lässt den Test scheitern, außer er wiederholt nur den Status.
- **Komponenten:** `tests/error-usage.test.ts` verbietet, dass Seiten und Komponenten den rohen Text
  eines Fehlers anzeigen.

Eine neue Fehlerursache braucht also einen Eintrag in `error_codes.rs`, den neu erzeugten Vertrag und
einen Text in `messages.ts`.

---

## 6. Datenimport-Architektur

### 6.1 Modulares Adapter-System

Die generische Import-Logik ist als eigenständiges Rust-Crate (`importer-core`)
implementiert. Quellenspezifische Parser, Fixtures und HTTP-Zugriffe liegen getrennt in
`importer-adapters`. Das Backend komponiert beide Crates und startet Imports über die
Admin-WebUI als asynchrone Tokio-Background-Tasks.

Das Kernkonzept ist ein Adapter-Pattern mit Trait-basierter Architektur:

- **Trait `WikiAdapter`:** Definiert `source_descriptor()`, `fetch_series_metadata()`, `fetch_issue_list()`, `fetch_issue_details(number)` und `fetch_cover(number, known_source_sha1)`. Der statische Descriptor identifiziert Quelle und Zielserie bereits vor dem ersten Netzwerkzugriff.
- **Weitere Auflagen:** `editions()` beschreibt sie als `EditionPlan`, `fetch_additional_novel(number)` liefert Romane, die in der Hauptauflage fehlen. Beide Methoden haben ein Standardverhalten; Adapter mit einer Auflage brauchen sie nicht. John Sinclair nutzt sie für die 2. bis 5. Auflage (DI-043, [Belege](john-sinclair-editions.md)).
- **Bildfreigaben:** `covers_permitted()` ist standardmäßig `false`; ohne dokumentierte Freigabe lädt der Import keine Cover. `series_media.rs` enthält das Verzeichnis der Serienlogos, die die Serien-API als `logo` ausliefert. Umfang und Pflege stehen in [`docs/media-permissions.md`](media-permissions.md).
- **`AdapterRegistry`:** Zentrale Registrierung aller verfügbaren Adapter. Doppelte Namen werden abgelehnt, die Ausgabe ist deterministisch sortiert. Das Backend erhält die produktive Registry ausschließlich von `importer-adapters::builtin_registry()` und stellt sie via `AppState` bereit.
- **`ProgressReporter`-Trait:** Entkoppelt die Fortschrittsmeldung von der Persistenz. Das Backend implementiert dieses Trait mit DB-Writes in die `import_jobs`-Tabelle, die Prüfung auf der Kommandozeile meldet ihren Fortschritt selbst.
- **`MaddraxAdapter` (v1.0):** Adapter für de.maddraxikon.com. Nutzt strukturierte MediaWiki-API-Antworten für Metadaten und die exakte, heftnummernbezogene Coverauswahl.

**Crate-Struktur:**

```
importer-core/             # Quellenunabhängiger Vertrag
└── src/
    ├── lib.rs             # Öffentliche API und Re-Exports
    ├── adapter.rs         # WikiAdapter-Trait + AdapterRegistry
    ├── completeness.rs    # Vollständigkeitsprüfung einer Publikationslinie
    ├── contract.rs        # Wiederverwendbare Adapter-Vertragsprüfung
    ├── editions.rs        # Auflagenplan und Ableitung der Hefte weiterer Auflagen
    ├── retry.rs           # Begrenzte Wiederholung vorübergehender Quellfehler
    ├── types.rs           # SeriesData, IssueData, CoverData, CoverIdentity
    └── progress.rs        # ProgressReporter-Trait
importer-adapters/         # Konkrete Quellen und lokale Fixtures
├── src/
│   ├── lib.rs             # builtin_registry()
│   ├── series_media.rs    # Verlagsname und Verzeichnis der Serienlogos
│   └── adapters/
│       ├── example.rs     # Netzwerkfreies Beispielmodul für Tests und als Vorlage
│       ├── maddrax.rs
│       ├── john_sinclair.rs
│       └── john_sinclair/
│           └── editions.rs  # Auflagen 2 bis 5 mit zusätzlichen Romanen
└── tests/fixtures/
```

### 6.2 Import-Ablauf

1. **Jobanlage:** Der Adminstart löst die Zielserie nur über den statischen Adapter-Descriptor auf, persistiert einen `pending`-Job und antwortet mit HTTP 202. Im Request findet kein Wiki-Zugriff statt.
2. **Asynchrone Ausführung:** Ein `tokio::spawn`-Task markiert den Job konditional als `running`; MariaDB bleibt die alleinige Quelle für Status und Fortschritt.
3. **Quellenprüfung:** Serien- und Heftdaten werden normalisiert und gegen `source_key`, Quell-ID, HTTPS-Host und Pflichtfelder validiert.
4. **Vollscan:** Jeder Lauf liest die aktuelle Heftliste vollständig. Jedes gemeldete Heft erhält genau ein Ergebnis: `created`, `updated`, `unchanged`, `skipped` oder `failed`.
5. **Idempotenter Vergleich:** Vorhandene Metadaten und Relationen werden gebündelt geladen. Nur neue oder geänderte Datensätze werden atomar geschrieben; unveränderte Relationen bleiben unberührt.
6. **Cover:** Nur freigegebene Serien erhalten Cover. Die technische MediaWiki-Dateiidentität wird bei jedem Vollscan verglichen. Nur fehlende oder geänderte Bildrevisionen werden geladen; ein Coverfehler zerstört keine validen bibliografischen Daten.
7. **Vollständigkeit:** Nach dem Vollscan prüft `CompletenessAudit`, ob die Quelle die Serie lückenlos abbildet. Blockierende Befunde verhindern die Freigabe einer neuen Serie. Eine bereits freigegebene Serie bleibt sichtbar; ihre Befunde erscheinen unter `/admin/warnings`.
8. **Weitere Auflagen:** Erst danach leitet `import_editions.rs` ihre Hefte aus den Datensätzen des laufenden Vollscans ab und ruft nur zusätzliche Romane ab. Jede Auflage hat eigene Ergebnisse und Befunde. Scheitert eine, bleiben Hauptauflage und übrige Auflagen unberührt.
9. **Recovery:** Abbruchwünsche werden vor Abruf und Persistenz geprüft. Neustart-Waisen enden als `interrupted`; ein zulässiger Retry erzeugt einen neuen verknüpften Vollscan.
10. **Polling und Prüfung:** Die Adminseite pollt den Job alle drei Sekunden, zeigt Detailzähler und Fehlerkontext und stoppt bei jedem terminalen Status.
11. **Aktivierung:** Importierte Serien bleiben inaktiv, bis ein Admin die Stichprobe geprüft und die Serie explizit aktiviert hat. Weitere Auflagen werden danach einzeln freigegeben und ausgeblendet; `series_publication_events` hält beides mit `edition_key` fest.

Die verbindlichen Hosts, Quell-IDs, Feldmappings und Referenz-Fixtures sind in [`docs/import-sources.md`](import-sources.md) dokumentiert.

### 6.3 Hinzufügen neuer Serien

Um eine neue Serie (z. B. Perry Rhodan via Perrypedia) zu integrieren, sind folgende Schritte erforderlich:

- Neuen Adapter unter `importer-adapters/src/adapters/` implementieren und mit lokalen Fixtures gegen `verify_adapter_contract` testen.
- Adapter einmalig in `importer-adapters::builtin_registry()` registrieren.
- Vollständigkeit der Quelle mit `lilly-importer audit <adapter>` prüfen und den bestandenen Bericht unter `docs/import-audits/` einchecken.
- Backend neu bauen und deployen — der neue Adapter erscheint automatisch in der Admin-UI.
- Admin startet den Import über die WebUI und aktiviert die Serie nach Prüfung.

Es sind keine Änderungen am Frontend, an der Datenbank oder an der Backend-Kern-Logik notwendig.
Für automatische Läufe wird der Adapter nach der Prüfung in `IMPORT_SCHEDULED_ADAPTERS`
ergänzt; ein leerer Wert wählt alle registrierten Adapter.
Eine vollständige Anleitung einschließlich Minimalbeispiel und Testmatrix steht in
[Neuen Import-Adapter hinzufügen](adding-import-adapter.md).

### 6.4 Modulgrenzen und Versionierung

| Modul | Aufgabe | Darf abhängen von |
| --- | --- | --- |
| `importer-core` | Vertrag, Datentypen, Normalisierung, Vertrags- und Vollständigkeitsprüfung | keinem anderen LILLY-Crate |
| `importer-adapters` | Quellen, Feldzuordnung, URLs, Serienlogos, Registrierung | `importer-core` |
| `importer` | Vollständigkeitsprüfung auf der Kommandozeile, ohne Datenbank | `importer-core` und `importer-adapters` |
| `backend` | Jobs, Persistenz, Prüfung, Freigabe, Zeitplan, API | `importer-core` sowie Registry und Logoverzeichnis aus `importer-adapters` |
| `frontend` | Oberfläche | nur der API |

Backend, `importer-core` und Frontend nennen keine unterstützte Serie und keinen konkreten
Adapter. Ausgenommen sind Testdaten und die Beispielzeile der Importvorlage. Der Test
`scripts/tests/test_import_modules.py` prüft diese Regeln in der CI.

**Ausfall eines Moduls:** Jedes Modul wird einzeln registriert. Lässt sich eines nicht
erzeugen oder wurde es entfernt, protokolliert das Backend den Fehler und startet mit den
übrigen. Auch der Zeitplan überspringt nur diesen Adapter. Bereits importierte Serien bleiben
nutzbar, weil Katalog, Sammlungen und Tausch nur auf die Datenbank zugreifen.

**Versionierung:**

- `name`, `source_key`, `series_slug` und `series_record_id` sind gespeicherte Identitäten.
  Sie ändern sich nur zusammen mit einer Datenmigration.
- `version()` hat die Form `MAJOR.MINOR`. MINOR steigt bei jeder Änderung der Feldzuordnung,
  MAJOR bei einem Wechsel der Quelle oder ihrer Identitäten. Danach folgt ein Vollimport.
- Der Vertrag in `importer-core` ist eine interne Schnittstelle. Eine Änderung am Trait passt
  alle Adapter im selben Pull Request an; ältere Vertragsversionen werden nicht unterstützt.

---

## 7. PWA und Offline-Strategie

### 7.1 Service Worker

SvelteKit baut `frontend/src/service-worker/index.ts` zusammen mit dem versionierten Web-App-Manifest. Der Service Worker implementiert folgende Caching-Strategien:

- **App Shell:** Statische Manifest-/Icon-Assets, Serienlogos und alle versionierten Buildartefakte werden bei der Installation gespeichert; JavaScript/CSS und Serienlogos werden Cache First ausgeliefert.
- **Offline-Seiten:** `/`, `/login`, `/collection` und `/collection/add` werden ebenfalls bei der Installation gespeichert. Ihr HTML ist für alle gleich und enthält keine Benutzerdaten. Navigationen verwenden Network First; ohne Verbindung liefert der Service Worker die gespeicherte Seite, unabhängig von Parametern wie `?status=owned`. Eine Adresse mit Schrägstrich am Ende leitet er wie der Server auf die Seite ohne ihn um. Besuchte Seiten speichert er nicht: Nach einem Deployment gehört deren HTML schon zur neuen Version und verweist auf Dateien, die der alten fehlen. Aus demselben Grund speichert er nur HTML, dessen Dateien er selbst kennt. Fehlen seine Offline-Seiten, etwa weil ein älterer Service Worker sie gelöscht hat, lädt er sie nach, sobald sich eine Seite seiner Version meldet.
- **API-Daten:** `/api/**` wird niemals im Service-Worker-Cache gespeichert. Alle Antworten tragen `Cache-Control: no-store`, damit auch der Browser sie nicht aufhebt; Firefox würde offline sonst alte Antworten statt der Offline-Kopie liefern. Sammlungs- und Katalogdaten werden online bevorzugt geladen und benutzergebunden in IndexedDB geschrieben.
- **Bilder:** Öffentliche Referenzcover können „Stale While Revalidate“ verwenden. Persönliche Fotos werden mit `private, no-store` ausgeliefert und nicht in einen gemeinsamen Service-Worker-Cache aufgenommen.
- **Updates:** Eine wartende Version wird angezeigt und nach ausdrücklicher Nutzeraktion aktiviert. Ungespeicherte Formulare erfordern eine zusätzliche Bestätigung. Alte Build-Caches bleiben bestehen, solange ein offener Tab seine neue Versionskennung noch nicht bestätigt hat; solange eine neue Version installiert wird oder wartet, löscht die aktive gar keinen Cache; fehlende alte Chunks werden aus dem vorherigen Cache bedient. Die Queue bleibt in IndexedDB erhalten. Ein fehlgeschlagener Download lässt die aktive Version nutzbar; eine ausgebliebene Aktivierung erhält einen Fehlerhinweis statt einer Reload-Schleife.

### 7.2 Offline-Fähigkeit

- **Lesen:** Ein authentifizierter Snapshot enthält ausschließlich den aktuellen Benutzerbezug, die aktiven MVP-Kataloge und die eigene Sammlung. `profiles`, `series`, `issues`, `collection_entries`, `mutations`, `conflicts` und `metadata` sind getrennte IndexedDB-Stores; private Schlüssel enthalten immer die Benutzer-ID. Der Snapshot (`schema_version` 2) umfasst die Hefte aller aktiven Auflagen, damit die Auswahl der Auflage und die Ermittlung fehlender Hefte offline gelten. Beim Wechsel auf Version 2 der lokalen Datenbank verwirft die App den alten Bestand einmalig und lädt ihn neu; noch nicht übertragene Änderungen und Konflikte bleiben erhalten.
- **Übersicht:** Die App speichert die vier zuletzt vom Server geladenen Kennzahlen der Sammlung mit dem Abrufzeitpunkt pro Benutzer in `metadata`. Offline zeigt sie diesen Stand mit Datum und Uhrzeit. Noch nicht übertragene Änderungen sind darin nicht enthalten. Ohne gespeicherte Werte stehen dort Striche. Scheitert nur die Abfrage, obwohl das Gerät online ist, nennt die Übersicht den Server als nicht erreichbar und bietet einen neuen Versuch an. Nach der Synchronisierung lädt die App die Statistik neu; bis zur Antwort bleiben die bisherigen Werte stehen.
- **Offline-Auth:** Nur ein echter Netzwerkfehler darf den zuletzt online bestätigten Benutzerkontext wiederherstellen. Eine 401-/Refresh-Ablehnung öffnet niemals eine Offline-Sitzung.
- **Schreiben:** Eintrag und Mutation werden in einer gemeinsamen IndexedDB-Transaktion mit Client-UUID und Basisrevision gespeichert. Pakete enthalten höchstens 100 Mutationen. Bereits versuchte Payloads bleiben unveränderlich; spätere Änderungen hängen mit neuer UUID von der bestätigten Server-ID/Revision ab. Fehlt ein Heft im lokalen Katalog, etwa kurz nach der Freigabe einer Auflage, speichert die App es direkt über den Server. Eine pro Benutzer atomar beanspruchte Sperre koordiniert Tabs (60 Sekunden Laufzeit, Verlängerung alle 20 Sekunden); nach einem Tab-Abbruch ist sie wieder übernehmbar. Snapshots und Listen erhalten offene Änderungen, Konflikte und deren Katalogreferenzen. Sync startet beim App-Start, beim `online`-Ereignis und manuell. Alle fünf Sekunden werden ausstehende Änderungen erneut übertragen oder die Erreichbarkeit geprüft.
- **Statuszeile:** `sync-status` unter der Kopfzeile nennt mit `data-state` genau einen Zustand: `offline`, `conflict`, `error`, `pending` oder `synchronized`, in dieser Reihenfolge. Sichtbar ist sie nur für Angemeldete und nur bei Bedarf. Wartende Änderungen erscheinen online erst nach zwei Sekunden, damit normales Speichern nichts bewegt. Nach dem Abgleich steht dort drei Sekunden „Alles synchronisiert“. Ein Fehler bleibt bis zum nächsten erfolgreichen Versuch stehen. Die Zeile gibt ihre Höhe als `--status-height` an alles weiter, was unter der Kopfzeile stehen bleibt.
- **Manueller Abgleich:** „Jetzt synchronisieren“ im Profil überträgt wartende Änderungen und lädt danach Katalog und Sammlung neu. Der Zeitpunkt des letzten Abgleichs steht daneben.
- **Idempotenz und Konflikte:** Das Backend speichert `(user_id, mutation_id)` samt Request-Fingerprint und Ergebnis. Wiederholungen ändern nichts doppelt; veraltete Revisionen werden geparkt. Der Nutzer entscheidet sichtbar zwischen Serverstand und erneutem Anwenden des lokalen Stands. Lehnt der Server eine Änderung schon beim Speichern ab, meldet die Seite das zusätzlich als Fehler und behält die Eingaben. Antwortet er dagegen mit 429 oder 5xx, bleibt die Änderung wie ohne Verbindung in der Warteschlange und gilt als auf dem Gerät gespeichert; ein zweiter Versuch würde sonst ein doppeltes Exemplar anlegen.
- **Listen nach der Synchronisierung:** Sammlung und Serienraster laden ihre Einträge neu, sobald Änderungen bestätigt oder geparkt sind oder ein Konflikt gelöst ist. Das gilt auch, wenn ein anderer Tab sie übertragen hat. Bestätigt der Server eine Änderung schon beim Speichern, zeigt die Seite sie selbst an; das Serienraster lädt dann nichts neu. Die bisherigen Einträge bleiben bis zur Antwort stehen, und ein offenes Detailfenster behält ungespeicherte Eingaben. Ändert es einen Eintrag, der offline angelegt und inzwischen übertragen wurde, verwendet die App dessen bestätigte Server-ID.
- **Offline-Suche:** Sie ignoriert Groß- und Kleinschreibung sowie Akzente wie die Kollation der Datenbank, damit online und offline dieselben Hefte erscheinen. `%`, `_` und `\` gelten in beiden Fällen als normale Zeichen.
- **Logout:** Bei ausstehenden Änderungen oder Konflikten wird vor dem Löschen eine Bestätigung verlangt. Profilkontext, Sammlung, Queue, Konflikte und Metadaten werden benutzerbezogen gelöscht; BroadcastChannel deaktiviert weitere Tabs. Ein synchrones Sperrmerkmal verhindert Offline-Wiederherstellung auch bei fehlgeschlagener IndexedDB-Bereinigung. Laufende Antworten sind an die Sitzungsversion gebunden. Löschfehler werden sichtbar gemeldet; eine erneute ausdrückliche Anmeldung darf die Identität wieder aktivieren. Der gemeinsame App-Cache darf bestehen bleiben.
- **Fotos:** Foto-Uploads sind im MVP bewusst onlinepflichtig. Ausgewählte Dateien werden nicht dauerhaft in einer Offline-Queue abgelegt; die UI meldet Übertragungsfehler und lässt vorhandene Fotos unverändert.
- **Tausch und Nachrichten:** Diese Funktionen erfordern eine aktive Internetverbindung. Die Bereiche `/trades` und `/messages` zeigen offline über `OnlineOnly` einen eindeutigen Hinweis mit Link zur Sammlung statt eines Ladefehlers; Anmeldung und Registrierung zeigen `OfflineNotice` und deaktivieren die OAuth-Buttons.
- **Nicht gecachte Routen:** Wird eine nicht gecachte Seite (z. B. `/trades`, `/admin`) direkt offline geöffnet, liefert der Service Worker die vorab gecachte statische Seite `offline.html` statt der Browser-Fehlerseite. Die statische Seite erklärt den Verbindungsbedarf, ohne private Online-Abfragen auszulösen. Online werden solche Anfragen unverändert durchgereicht.

### 7.3 Performance-Gates

`npm run test:lighthouse` misst den anonymen Einstieg über `/` einschließlich Weiterleitung nach `/login` und die authentifizierte Route `/collection` je fünfmal. Jeder Lauf startet einen neuen Browserprozess mit leerem HTTP-Cache, Cache Storage und IndexedDB sowie ohne Service Worker. Nur für die Sammlung werden Sitzungscookies per API-Login gesetzt; es gibt keinen vorbereitenden UI-Besuch. Die E2E-Fixture enthält 200 Einträge aus beiden Startserien, Z0–Z4, drei Statuswerte und 200 lokale Cover (320 × 480 Pixel). Sichtbarer Seiteninhalt, Identität, Zielroute und Fehlerfreiheit werden zusätzlich geprüft.

Pro Route gelten getrennte Mediane: FCP ≤ 3.000 ms und Performance ≥ 0,90. Das Profil verwendet 412 × 823 CSS-Pixel, DPR 1,75, simulierte RTT 150 ms, Durchsatz 1.638,4 Kbit/s, Request-Latenz 562,5 ms, Download 1.474,56 Kbit/s, Upload 675 Kbit/s und CPU-Faktor 4. Ungültige Messungen machen die Serie ungültig; es werden keine besten Läufe ausgewählt. Berichte enthalten Einzelwerte, Toolversionen, Git-Basis und Kennzeichnung uncommitteter Änderungen. Auth-Cookies werden geschwärzt. CI archiviert JSON/HTML und Zusammenfassung privat für 14 Tage.

Der Messbrowser ist standardmäßig Playwrights Chromium Headless Shell; jeder Lauf isoliert auch den Lighthouse-Prozess und verwendet genau einen Tab. Das erste Cover im Sammlungsraster lädt sofort mit hoher Priorität, weitere Cover verzögert. Caddy komprimiert geeignete Antworten mit Zstandard oder gzip; Standard- und Deployment-Konfiguration verwenden dafür dieselbe Einstellung.

Der separate Befehl `npm run test:pwa:update` prüft zwei Produktionsbuilds unter derselben Origin in allen drei Browsern. Die CI führt ihn zusätzlich zur Browsermatrix und zur mobilen Chromium-Emulation verbindlich aus. Browsergrenzen, verschobene Gerätetests und konkrete Ergebnisse stehen in [der Abnahmedokumentation](pwa-performance-acceptance.md).

---

## 8. Deployment

### 8.1 Docker Compose-Struktur

Die Entwicklungsumgebung verwendet `docker-compose.yml`, die Produktion den
gesonderten Stack unter `deploy/`. Mindestens nötig sind 2 CPU-Kerne, 4 GB RAM
und 40 GB Speicherplatz. Empfohlene Werte, Betriebssystem, Dienste und bewusst
externe Abhängigkeiten stehen in den
[Host-Anforderungen](server-deployment.md#host-requirements).

Produktive Releases verwenden `deploy/docker-compose.production.yml`. Der Verweis
`/opt/lilly/current` kennzeichnet die aktive Anwendung. Vor dem Containerstart hält
`/opt/lilly/infrastructure` unabhängig davon die zuletzt versuchte Infrastruktur
und deren Recovery-Skripte fest. Bei einem Anwendungsrollback bleibt dieser Verweis
erhalten. Der Restore verwendet diese Compose-Konfiguration, sperrt parallele
Deployments und Backups und prüft vor Änderungen das konfigurierte Datenbankimage
gegen den laufenden Container. Einzelheiten stehen in [der Betriebsanleitung](server-deployment.md).

Deployments aktualisieren den stabilen Backup-Einstieg
`/opt/lilly/shared/backup.sh` atomar aus dem neuen Release. Dienst und manuelle
Backups verwenden diesen auch nach einem Anwendungsrollback. Backups erwerben
zuerst dieselbe Deployment-Sperre und anschließend die Backup-Sperre; das vom
Deployment gestartete Backup verwendet den geerbten Sperrdeskriptor weiter.
Ein noch auf alte Skripte zeigender systemd-Dienst verhindert das Upgrade bis zur
Aktualisierung seiner geladenen Konfiguration.

Host-Betriebseinstellungen liegen in `shared/.env.operations`: tägliche lokale
Backups gegen 03:30 Uhr (`Europe/Berlin`), bis zu 15 Minuten Streuung und 14 Tage
Aufbewahrung. `shared/backup-tools` verweist atomar auf das vollständige aktuelle
Hilfsprogrammbündel und bleibt bei einem Anwendungsrollback erhalten. Fehler-E-Mails
werden unabhängig von Backend und Datenbank über den vorhandenen SMTP-Zugang an
explizite Betriebsadressen gesendet. Wiederherstellbare Sätze enthalten Datenbank,
Medien, Ledger, private Konfiguration und Release-Informationen mit Prüfsummen.
Aktuelle Recovery-Werkzeuge werden getrennt von der datenbankgebundenen
Infrastruktur archiviert. Ein Neuaufbau stellt auch die gemeinsamen Backup- und
Fehlerbenachrichtigungs-Einstiegspunkte mit den Rechten des Deploymentkontos her.
Logische Vorwärtsrestores unterstützen die geprüften Übergänge von MariaDB 12.3 und 13.0 auf 13.1;
der exakte Abgleich zwischen konfiguriertem und laufendem Datenbankimage bleibt bestehen.

### 8.2 Volumes

- **`db_data`:** Persistenter MariaDB-Speicher.
- **`media_data`:** Referenzcover und Nutzer-Uploads. Caddy liefert ausschließlich öffentliche Referenzcover aus; private Fotos laufen über die Backend-Autorisierung.
- **`transfer_data`:** Private, zeitlich begrenzte Import- und Exportarchive; nicht Teil der Backups.
- **`caddy_data`:** Persistenter Caddy-Zustand; produktives TLS wird von Traefik terminiert.
- **Live-Ledger:** Separater Host-Bind-Mount außerhalb der Backup-Rotation. Der neueste erhaltene Stand wird vor Freigabe wiederhergestellter Daten abgespielt.

### 8.3 Environment-Konfiguration

Sensible Konfigurationswerte werden über eine `.env`-Datei injiziert:

- `DATABASE_URL` – MariaDB-Verbindungsstring
- `JWT_SECRET` – Signaturschlüssel für JWT-Tokens; daraus wird auch der Schlüssel für die Geheimnisse des zweiten Faktors abgeleitet
- `PASSWORD_RESET_TTL_SECONDS` – Gültigkeit eines Passwort-Reset-Links (Standard: 3600 Sekunden)
- `TRUSTED_PROXY_CIDRS` – einzige Netze, deren Forwarding-Header das Backend auswertet
- `RATE_LIMIT_*` – Policy-Grenzen im Format `MAX_REQUESTS/WINDOW_SECONDS`
- `ADMIN_EMAIL` – normalisierte E-Mail-Adresse eines bestehenden Kontos; beim Serverstart wird eine echte Beförderung transaktional auditiert
- `MEDIA_PATH` – Pfad zum Media-Volume für Cover-Bilder und Nutzer-Uploads (Standard: `/media`)
- `ACCOUNT_ERASURE_LEDGER_PATH` – append-only Restore-Sperrdatei außerhalb der Datenbank (Standard: `/erasure-ledger/account-erasure.log`)
- `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`
- `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`
- `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` / `WEBAUTHN_ALLOWED_ORIGINS` – Domain, Name und erlaubte Origins für Passkeys
- `LILLY_PUBLIC_HOST` – Öffentliche Domain für den Traefik-Router
- `APP_BASE_URL` / `COOKIE_SECURE` – Öffentliche HTTPS-URL und sichere Sitzungscookies
- `RUST_LOG` – Log-Level für das Backend

Weitere Admins werden ohne Passwortübergabe über denselben transaktionalen Rollenservice
befördert: `lilly-backend admin promote --email user@example.org`. Eine Beförderung liefert
Exitcode 0, eine bereits bestehende Adminrolle 4, ungültige Eingaben 2, unbekannte Konten 3
und Datenbankfehler 1. `lilly-backend admin reset-two-factor --email user@example.org` setzt einen
verlorenen zweiten Faktor zurück und nutzt zusätzlich 5 für Konten ohne zweiten Faktor, 6 für Konten in
der Löschfrist und 7, wenn das Zurücksetzen gelang, die E-Mail an das Mitglied aber nicht.

### 8.4 Backup-Strategie

- **Datenbank und Medien:** Gemeinsamer lokaler Sicherungssatz mit `mariadb-dump` und Medienarchiv, täglich über den systemd-Timer, Aufbewahrung maximal 14 Tage. Schreibende Backend-Prozesse werden während des Sicherungsfensters pausiert.
- **Speicherort:** Dediziertes lokales Verzeichnis, standardmäßig `/opt/lilly/backups`; ein externer Speicher ist für dieses Betriebsmodell nicht eingerichtet.
- **Lösch-Ledger:** Wird bei jedem Backup separat gesichert, bei einem Restore aber niemals durch eine ältere Kopie ersetzt. Vor dem Start der öffentlichen Dienste wird es zwingend gegen die restaurierte Datenbank abgespielt.
- **Konfiguration:** Veröffentlichbare Vorlagen bleiben im Repository. Private Betriebs-/Produktionsdateien und die Infrastrukturkonfiguration werden im zugriffsbeschränkten Sicherungssatz mit Prüfsummen erfasst. Sie unterliegen derselben Rotation wie personenbezogene Sicherungsdaten.
- **Nachweise:** Automatisierte Containerabnahme vor Deployment und mindestens monatliche isolierte Restore-Probe mit Datensatz-/Fotoprüfung und neuestem Ledger. Details stehen im Betriebs- und Abnahmehandbuch.

---

## 9. Projektstruktur

Das Monorepo ist wie folgt aufgebaut (Auszug). Arbeitsweise und Konventionen beschreibt das
[Entwicklerhandbuch](../CONTRIBUTING.md).

```
lilly/
├── Cargo.toml                # Workspace-Root (backend, importer, importer-core, importer-adapters)
├── frontend/                 # SvelteKit PWA
│   ├── src/
│   │   ├── routes/           # SvelteKit File-Based Routing
│   │   │   ├── admin/        # Admin-Bereich (eigener Routenpräfix)
│   │   │   │   ├── series/   # Serien-Verwaltung
│   │   │   │   └── import/   # Import starten & Prüfansicht
│   │   │   └── series/       # Öffentliche Serien-Ansicht
│   │   ├── lib/
│   │   │   ├── components/   # Wiederverwendbare UI-Komponenten
│   │   │   ├── stores/       # Gemeinsamer Zustand (z. B. Auth)
│   │   │   ├── offline/      # IndexedDB, Mutationswarteschlange, Synchronisation
│   │   │   ├── errors/       # Fehlerklassen und deutsche Texte je Code
│   │   │   └── api/          # API-Client (fetch-Wrapper)
│   │   └── service-worker.ts
│   ├── static/               # Statische Assets, PWA-Manifest
│   └── Dockerfile
├── backend/                  # Rust / Axum API
│   ├── src/
│   │   ├── main.rs
│   │   ├── routes/           # API-Endpunkte (auth, series, admin, health)
│   │   ├── models/           # Datenstrukturen / DTOs
│   │   ├── db/               # SQLx-Queries (users, series, issues, import_jobs)
│   │   ├── auth/             # JWT, OAuth, argon2, AdminUser-Guard
│   │   └── services/         # Business-Logik (Email, Import-Orchestrierung)
│   ├── migrations/           # SQLx-Datenbankmigrationen
│   └── Dockerfile
├── importer-core/            # Quellenunabhängiger WikiAdapter-Vertrag
│   └── src/
│       ├── lib.rs            # Öffentliche API
│       ├── adapter.rs        # WikiAdapter-Trait + AdapterRegistry
│       ├── types.rs          # SeriesData, IssueData, CoverData
│       ├── progress.rs       # ProgressReporter-Trait
│       └── contract.rs       # Gemeinsame Adapter-Vertragsprüfung
├── importer-adapters/        # Built-in-Adapter, Parser und Offline-Fixtures
│   ├── src/adapters/         # Maddrax und John Sinclair
│   └── tests/fixtures/       # Deterministische Quellantworten
├── importer/                 # Kommandozeile für die Vollständigkeitsprüfung
├── deploy/                   # Produktions-Stack, Deployment-, Backup- und Restore-Skripte
├── scripts/                  # OpenAPI-Export, Abnahmeläufe und deren Tests
├── docs/                     # Anforderungen, Architektur und Handbücher
├── docker-compose.yml
├── Caddyfile
├── .env.example
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

---

## 10. Sicherheitsarchitektur

- **TLS:** Der gemeinsame Traefik-Proxy terminiert produktives HTTPS und übernimmt die HTTP-Weiterleitung auf HTTPS gemäß dem Server-Runbook. Caddys Host-Port bleibt ausschließlich auf Loopback erreichbar.
- **CORS:** Strikte CORS-Policy – nur die eigene Domain ist als Origin erlaubt.
- **Rate Limiting:** Ein zentraler Sliding-Window-Limiter schützt die gesamte API. Öffentliche
  Aufrufe sind standardmäßig auf 120/Minute je Client begrenzt, authentifizierte Aufrufe auf
  600/Minute je Client und Nutzer. Login, Registrierung, OAuth, Passkeys, zweiter Faktor, Refresh,
  Verifikationsmail, Passwort-Reset und Feedback besitzen engere, separat konfigurierbare Policies. `429` liefert sowohl
  `Retry-After` als auch `retry_after_seconds`. Der In-Memory-Speicher ist für eine einzelne
  Backend-Instanz vorgesehen; mehrere Instanzen benötigen später einen gemeinsamen Store.
- **Proxy-Vertrauen:** `Forwarded`, `X-Forwarded-For` und `X-Real-IP` werden nur akzeptiert, wenn
  der unmittelbare Socket-Peer in `TRUSTED_PROXY_CIDRS` liegt. Die Referenzkonfiguration
  ersetzt nicht vertrauenswürdige Header am öffentlichen Traefik-Eingang und wertet die Kette danach von rechts aus.
- **Input-Validierung:** Alle Eingaben werden serverseitig validiert (serde + validator-Crate). SQL Injection wird durch SQLx-Prepared-Statements verhindert.
- **XSS:** SvelteKit escaped Output automatisch. User-generierte Notizen werden ausschließlich als Text gespeichert und gerendert; ungeprüftes HTML wird nicht ausgegeben.
- **CSRF:** Access- und Refresh-Token liegen in `HttpOnly`-Cookies mit `SameSite=Lax`; mutierende
  Browseraufrufe verwenden JSON und die CORS-Policy erlaubt nur die eigene Origin. Zusätzlich
  lehnt die Middleware `enforce_same_origin` (`services/browser_security.rs`) jede
  zustandsändernde Anfrage (POST, PUT, PATCH, DELETE) ab, deren `Origin` nicht `APP_BASE_URL`
  entspricht (lokale Entwicklungs-Origins nur bei `COOKIE_SECURE=false`) oder die ohne `Origin`
  als `Sec-Fetch-Site: cross-site` gemeldet wird (`403 CROSS_ORIGIN_REQUEST_REJECTED`). Lesende
  Anfragen verändern keinen Zustand. OAuth nutzt zusätzlich einmaligen State, PKCE und eine
  gebundene Browserkennung; Passkey-Vorgänge und Anmeldungen, denen der zweite Faktor fehlt, sind
  einmalig und ebenfalls an den Browser gebunden.
- **Sicherheits-Header:** Die API setzt `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer` und eine restriktive CSP (`default-src 'none'`). Das Frontend
  liefert über die `csp`-Option des SvelteKit-Plugins in `vite.config.ts` eine Content-Security-Policy (`default-src 'self'`,
  Skripte nur mit Nonce/Hash, `object-src 'none'`, `frame-ancestors 'self'`, `base-uri 'self'`,
  `form-action 'self'`; `style-src` erlaubt Inline-Style-Attribute, da die Oberfläche sie
  verwendet) sowie über `hooks.server.ts` `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy` und `Cross-Origin-Opener-Policy`. HSTS setzt Traefik.
  Fremde Ressourcen (Fonts, Skripte, Analytics) werden nicht geladen. Alle Verbindungen zu anderen
  Servern stehen im [Verzeichnis ausgehender Verbindungen](outbound-connections.md).
- **Abhängigkeits-Prüfung:** Der Workflow `security.yml` führt bei Änderungen an Lockfiles sowie
  wöchentlich `npm audit --audit-level=high` und `cargo audit` (RustSec) aus.
- **Passwort-Reset:** Unbekannte, unbestätigte, reine OAuth-, reine Passkey- und berechtigte Adressen
  erhalten denselben Status und Body. Rohe Reset-Tokens werden weder gespeichert noch protokolliert,
  parallele Bestätigungen werden per Zeilensperre auf genau einen Erfolg begrenzt und alle
  Refresh-Tokens werden atomar widerrufen.
- **Upload-Sicherheit:** Nur erfolgreich dekodierbare JPEG-, PNG- und WebP-Inhalte sind erlaubt;
  Dateiname und Client-MIME-Typ werden nicht vertraut. Maximale Eingabegröße: 5 MiB. Container,
  Abmessungen und Pixelzahl werden vor teurer Verarbeitung begrenzt. Das Backend korrigiert die
  Orientierung, skaliert ohne Hochskalierung auf maximal 2048 px, entfernt Metadaten und erzeugt
  ein kanonisches JPEG-Derivat. Caddy veröffentlicht ausschließlich Referenzcover unter
  `/media/covers/*`; Nutzerfotos werden nach Owner-/Privacy-Prüfung durch die API gestreamt.
- **Datenschutz:** E-Mail-Adressen werden normalisiert und nur für notwendige Kontofunktionen
  verwendet. Rate-Limit-Schlüssel für Account, Token, Client und Nutzer sind geheime
  SHA-256-Fingerprints. Eine Kontolöschung wird sieben Tage nach der sofortigen Deaktivierung
  ausgeführt. Eigene Daten und Dateien werden gelöscht; gemeinsame terminale Tauschhistorie wird
  irreversibel anonymisiert. Das append-only Lösch-Ledger verhindert die Wiederbelebung nach einem
  Backup-Restore. Das vollständige Inventar steht in `docs/privacy-data-inventory.md`.

## Sammlungsübertragung und persönliche Datenauskunft

Die Backend-Module `collection_transfer`, `data_transfer` und `data_export`
trennen Dateiformat/Validierung, kontogebundene Aufträge und Auskunftsprojektionen.
Der ergänzende Import verwendet dieselbe transaktionale Sammlungsanlage wie die
interaktive API. Eine Datenbank-Zuordnung mit Insert-Trigger vergibt stabile
Exemplar-Kennungen auf allen Schreibwegen; Löschmarkierungen verhindern eine
Wiederanlage aus alten Dateien, auch nach einem Tausch.

Ein pro Backendprozess laufender Worker beansprucht Aufträge atomar in MariaDB.
Importbestätigungen sind idempotent, jede neue Zeile wird zusammen mit ihrem
Ergebnisbeleg committed. Auskünfte lesen einen konsistenten Snapshot und kopieren
eigene Medien privat, bevor das ZIP vollständig geprüft und veröffentlicht wird.
Beteiligte Kontozustände werden vor Veröffentlichung und Download erneut geprüft.

Das zusätzliche Volume `transfer_data` ist ausschließlich im Backend gemountet.
Es enthält befristete Quellen, Staging-Dateien und ZIP-Archive, nicht die dauerhaften
Originalmedien. Prozesslokale Schreib-Leases verhindern ein Rennen zwischen
Dateierstellung und Bereinigung. Datenbankaufträge erhalten nötige Dateiverweise
über die Kontolöschung hinaus, bis die Bereinigung tatsächlich abgeschlossen ist.
Nach Restore werden fehlende Dateien und verwaiste Verzeichnisse abgeglichen.

Verträge und Grenzen stehen in [Sammlungsübertragung](collection-transfer-format.md),
[Datenauskunft](personal-data-export.md) und [Dateninventar](privacy-data-inventory.md).

---

_Ende des Architektur- und Designdokuments_
