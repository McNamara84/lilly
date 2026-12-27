# Ausgehende Verbindungen und Empfänger

Dieses Dokument ist das verbindliche Verzeichnis aller Verbindungen, die LILLY zu anderen
Servern aufbaut, und der Daten, die dabei übertragen werden. Es gehört zu NFR-PRIV-005 und
ergänzt das [Dateninventar](privacy-data-inventory.md), das die gespeicherten Daten beschreibt.
Eine neue Verbindung muss hier vor der Auslieferung stehen. Ein Test vergleicht Code und
Verzeichnis (siehe [Automatische Prüfungen](#automatische-prüfungen)).

## Grundsätze

- LILLY verkauft keine personenbezogenen Daten und gibt sie nicht an Werbenetzwerke, Datenhändler
  oder Analysedienste weiter. Die Anwendung enthält keine externe Analyse, Werbung oder Telemetrie.
- Der Browser lädt Seiten, Skripte, Schriften, Logos und Cover ausschließlich vom eigenen Server.
- Verbindungen mit Personenbezug entstehen nur durch eine Handlung der betroffenen Person:
  Registrierung, Passwort-Reset, Feedback oder die Wahl eines Anmeldeanbieters.
- Technische Dienstleister wählt der Betreiber. Sie sind abschaltbar oder austauschbar und
  erhalten nur die Daten, die ihre Aufgabe benötigt.

## Verbindungen des Servers

| Ziel | Modul | Auslöser | Übertragene Daten | Betreiber |
| --- | --- | --- | --- | --- |
| Maildienst aus `SMTP_HOST` | `backend/src/services/email.rs` | Registrierung, erneute Bestätigungsmail, Passwort-Reset, Wiederherstellung ohne Passwort, Hinweis nach Änderungen an Passkeys oder zweitem Faktor, Feedback an die Admins | E-Mail-Adresse, Anzeigename und E-Mail-Text mit dem einmaligen Link. Bei Feedback: Adresse und Name der Admins, die Nachricht und eine freiwillige Antwortadresse. | Dienst frei wählbar. In Produktion ist Transportverschlüsselung Pflicht. |
| Google: `accounts.google.com`, `oauth2.googleapis.com`, `openidconnect.googleapis.com` | `backend/src/services/oauth.rs` | Person wählt „Google“ | Client-Kennung, Rücksprungadresse, Berechtigungen `openid email profile` und technische Werte des Anmeldevorgangs (State, PKCE, Autorisierungscode). LILLY sendet keine gespeicherten Kontodaten. | Ohne `GOOGLE_OAUTH_CLIENT_ID` und `GOOGLE_OAUTH_CLIENT_SECRET` abgeschaltet |
| GitHub: `github.com`, `api.github.com` | `backend/src/services/oauth.rs` | Person wählt „GitHub“ | Wie bei Google, mit den Berechtigungen `read:user user:email` | Ohne `GITHUB_OAUTH_CLIENT_ID` und `GITHUB_OAUTH_CLIENT_SECRET` abgeschaltet |
| Maddraxikon: `de.maddraxikon.com` | `importer-adapters/src/adapters/maddrax.rs`, `importer-adapters/src/cover_image.rs` | Import durch einen Admin oder den Zeitplan | Abgefragte Heft- und Dateinamen, allgemeine Programmkennung. Keine Nutzerdaten. | Zeitplan über `IMPORT_SCHEDULER_ENABLED` und `IMPORT_SCHEDULED_ADAPTERS` steuerbar |
| Gruselroman-Wiki: `www.gruselroman-wiki.de` | `importer-adapters/src/adapters/john_sinclair.rs`, `importer-adapters/src/cover_image.rs` | Import durch einen Admin oder den Zeitplan | Wie beim Maddraxikon | Wie beim Maddraxikon |

Die Bildadressen der Cover stammen aus den Antworten der Wikis. Den Abruf übernimmt immer der
Server; er speichert die Bilder und liefert sie selbst aus.

Beim Anmelden leitet LILLY den Browser zur Seite des Anbieters weiter. Der Anbieter erfährt dann
wie bei jedem Seitenaufruf die IP-Adresse. Vor dieser Auswahl entsteht keine Verbindung. Abgerufen
werden nur Anbieter-ID, bestätigte E-Mail-Adresse und Anzeigename. Zugriffstoken werden nicht
gespeichert.

### Verbindungen des Betriebs

Diese Verbindungen baut nicht die Anwendung auf, sondern der Betrieb des Servers. Sie enthalten
keine Nutzerdaten.

| Ziel | Modul | Auslöser | Übertragene Daten |
| --- | --- | --- | --- |
| Maildienst aus `SMTP_HOST` | `deploy/scripts/operations.py` | Fehlgeschlagenes Backup | Technischer Status an die Adresse des Betreibers |
| Image-Registries `ghcr.io` und Docker Hub | `deploy/docker-compose.production.yml` | Deployment | Abruf der Container-Images |
| Zertifikatsstelle von Traefik | Server-Runbook | Ausstellung und Erneuerung des TLS-Zertifikats | Domainname |

Backups bleiben auf dem Server. Ein externes Backup-Ziel wäre eine neue Verbindung und müsste hier
ergänzt werden.

## Verbindungen des Browsers

Die Content-Security-Policy in `frontend/vite.config.ts` erlaubt nur den eigenen Server. Das bloße
Ansehen einer Seite teilt daher keinem Wiki und keinem anderen Dritten die IP-Adresse mit.

- **Cover:** Die Oberfläche zeigt nur Bilder aus `cover_local_path`. Das Feld `cover_url` kann aus
  älteren Importen noch Wiki-Adressen enthalten und wird deshalb nie als Bildquelle verwendet.
  Fehlt ein lokales Bild, erscheint ein Platzhalter.
- **Quellenlinks:** Heftseiten verlinken den Artikel im Quell-Wiki. Die Verbindung entsteht erst
  beim Anklicken; `noreferrer` unterdrückt die Herkunftsseite.
- **API-Dokumentation:** Swagger UI wird aus dem Backend ausgeliefert, siehe
  [REST-API](api.md#lokale-interaktive-dokumentation).

## Öffentliche Ansichten

Ohne Anmeldung sind personenbezogene Daten nur nach einer ausdrücklichen Freigabe sichtbar. Jede
Freigabe ist standardmäßig aus und einzeln widerrufbar.

| Freigabe | Endpunkt | Sichtbare Daten |
| --- | --- | --- |
| Profil öffentlich | `/api/v1/users/{user_id}/profile`, `/api/v1/users/{user_id}/avatar` | Anzeigename, Avatar, Standort, Mitgliedsdatum, durchschnittliche Tauschbewertungen. Die Statistik (`/api/v1/community/statistics`) nennt aktive Tauschpartner mit Namen. |
| Sammlung öffentlich | `/api/v1/users/{user_id}/collection`, `/api/v1/users/{user_id}/collection/stats` | Exemplare mit Status, Zustand, Auflage und Heftnotiz. Die Oberfläche warnt vor der Freigabe der Notizen. Statistik nur, wenn auch das Profil öffentlich ist. |
| Profil und Sammlung öffentlich | `/api/v1/users` | Eintrag in der Liste öffentlicher Sammlungen |
| Wunschliste per Link | `/api/v1/shared-lists/{token}` | Hefte der Liste, auf Wunsch die Auflage. Anzeigename nur bei öffentlichem Profil. |
| Tauschliste per Link | `/api/v1/shared-lists/{token}` | Wie die Wunschliste, auf Wunsch zusätzlich der Zustand |

E-Mail-Adresse, private Fotos und Anmeldedaten sind in keiner dieser Ansichten enthalten.

Kommentare zu Romanen (`/api/v1/novels/{id}/comments`) sind mit dem Absenden öffentlich. Anzeigename
und Avatar erscheinen dabei nur, solange das Profil öffentlich ist. Von den Sternen
(`/api/v1/novels/{id}/rating`) sind nur Anzahl und Durchschnitt sichtbar.

Die Community-Statistik enthält auch Summen über private Sammlungen, aber keine Angabe, wem sie
gehören. Die Regeln stehen unter [Community](community.md#statistik).

## Automatische Prüfungen

- `scripts/tests/test_outbound_connections.py` vergleicht alle externen Adressen und alle Module
  mit HTTP- oder SMTP-Client mit diesem Verzeichnis. Der Test prüft außerdem die
  Content-Security-Policy und schlägt bei bekannten Analyse- und Werbepaketen fehl.
- Alle Playwright-Tests schlagen fehl, sobald eine Seite einen fremden Server anspricht oder gegen
  die Content-Security-Policy verstößt (`frontend/e2e/own-origin.ts`).
  `frontend/e2e/own-origin.spec.ts` besucht dafür die wichtigen öffentlichen und angemeldeten Seiten.
