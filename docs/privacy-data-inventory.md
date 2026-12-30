# Datenschutz-Dateninventar und Kontolöschung

Dieses Dokument ist die verbindliche Checkliste für personenbezogene Daten in LILLY. Jede neue Migration, Tabelle, Dateiablage oder Cache-Struktur mit Nutzerbezug muss hier vor der Auslieferung ergänzt werden. Die technische Umsetzung der Kontolöschung gehört zu BN-007 und NFR-PRIV-004.

## Löschablauf

Eine Löschanforderung erfordert die Phrase `KONTO LÖSCHEN` und eine höchstens zehn Minuten alte Authentifizierung mit Passwort, Google, GitHub oder Passkey. Das Konto wird unmittelbar auf `pending_deletion` gesetzt, aus öffentlichen Ansichten und dem Matching entfernt und von normalen API-Zugriffen ausgeschlossen. Alle Sessions und temporären Zugangsdaten werden widerrufen. Über einen auf die Löschroute begrenzten Recovery-Cookie kann die Anforderung sieben Tage lang widerrufen werden.

Nach Ablauf beansprucht ein Worker den Job atomar. Bevor er Daten löscht, schreibt er den zufälligen, nicht aus Kontodaten ableitbaren `erasure_subject` dauerhaft in das append-only Restore-Ledger. Erst danach löscht er eigene Daten, anonymisiert gemeinsam benötigte Historie und reiht Dateien in die persistente Medien-Löschwarteschlange ein. Ein Job gilt erst nach erfolgreicher Dateibereinigung als abgeschlossen. Fehler werden ohne personenbezogene Inhalte gespeichert und mit begrenztem exponentiellem Backoff wiederholt.

## Inventar und Strategie

| Speicher oder Entität                                | Personenbezug                                                     | Verhalten bei Anforderung                                               | Endgültige Strategie                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `users`                                              | E-Mail, Anzeigename, Ort, Passwort-Hash, Avatar-Key, Sichtbarkeit | Konto deaktivieren, Sichtbarkeit ausschalten, `session_version` erhöhen | Zeile vollständig löschen                                                                        |
| `privacy_consents`                                   | Nutzer, Policy-Version und Zeitpunkt                              | bis zum möglichen Widerruf behalten                                     | kaskadierend löschen                                                                             |
| `oauth_identities`                                   | Provider und Provider-Subject                                     | normale Anmeldung sperren                                               | kaskadierend löschen                                                                             |
| `users.webauthn_user_handle`, `passkey_credentials`  | zufälliger Konto-Wert, Credential-ID, öffentlicher Schlüssel, Zähler, Name und Zeitpunkte; nie private Schlüssel oder biometrische Daten | normale Anmeldung sperren                                               | kaskadierend löschen                                                                             |
| `passkey_ceremonies`                                 | kurzlebiger Vorgang; bei Registrierung mit Name und E-Mail-Adresse, höchstens zehn Minuten zuzüglich Bereinigungslauf | kontobezogene Vorgänge sofort entfernen                                 | löschen/kaskadieren; reguläre TTL bleibt zusätzliche Grenze                                      |
| `passkey_recovery_tokens`                            | gehashter Wiederherstellungslink und Nutzer-FK                    | sofort löschen                                                          | kaskadierend löschen                                                                             |
| `two_factor_credentials`, `two_factor_setups`        | verschlüsseltes Geheimnis der Authenticator-App, letzter Zeitschritt und Aktivierung; im Export nur Aktivierung und Zahl der übrigen Codes | normale Anmeldung sperren                                               | kaskadierend löschen; begonnene Einrichtungen laufen nach zehn Minuten ab                        |
| `two_factor_recovery_codes`                          | Hash und Verbrauch der Wiederherstellungscodes                    | normale Anmeldung sperren                                               | kaskadierend löschen                                                                             |
| `two_factor_challenges`                              | begonnene Anmeldung ohne Code, höchstens zehn Minuten zuzüglich Bereinigungslauf | sofort entfernen                                                        | löschen/kaskadieren; reguläre TTL bleibt zusätzliche Grenze                                      |
| `security_events`                                    | Aktion, Zeitpunkt und Fingerabdruck der Client-Adresse; Aktion und Zeitpunkt im Export enthalten | unverändert; nach 180 Tagen löschen                                     | kaskadierend löschen                                                                             |
| `refresh_tokens`, `password_reset_tokens`            | Session-/Reset-Geheimnisse als Hash                               | sofort widerrufen beziehungsweise löschen                               | kaskadierend löschen                                                                             |
| `pending_oauth_links`, `oauth_authorization_flows`   | E-Mail beziehungsweise kurzlebiger OAuth-Kontext                  | kontobezogene Vorgänge sofort entfernen                                 | löschen/kaskadieren; reguläre TTL bleibt zusätzliche Grenze                                      |
| `account_erasure_recovery_tokens`                    | gehashter Recovery-Token und Nutzer-FK                            | nur Status und Widerruf erlauben                                        | beim Widerruf verbrauchen, sonst kaskadierend löschen                                            |
| `account_erasure_jobs`                               | technische Nutzerreferenz während der Ausführung                  | Termin und frühere Sichtbarkeit speichern                               | Nutzerreferenz und Restore-Identifier entfernen; nur technischer Status bleibt                   |
| `collection_entries`, `collection_mutation_receipts` | Sammlung, Zustand, Auflage, Notiz                                 | privat halten und aus Matching entfernen                                | kaskadierend löschen                                                                             |
| `novel_reading_status`                               | gelesene Romane und Zeitpunkt; im Export enthalten                | privat; nie Teil öffentlicher Profile                                   | kaskadierend löschen                                                                             |
| `list_shares`                                        | Freigabe von Wunsch-/Tauschliste, Detailwahl und Link-Token; im Export ohne Token | Links sofort wie unbekannte Links behandeln                             | kaskadierend löschen                                                                             |
| `collection_photos`, Nutzeravatar                    | Storage-Key und private Bilddatei                                 | nicht mehr öffentlich ausliefern                                        | DB-Zeile löschen; Datei über `media_deletion_jobs` retry-fähig entfernen                         |
| Referenzcover                                        | öffentliches Werk-/Ausgabenbild                                   | unverändert                                                             | behalten; kein nutzereigenes Datum                                                               |
| `trade_matches`, `trade_match_items`                 | aktuelle Beziehung zweier Nutzer                                  | Matches des Kontos entfernen                                            | kaskadierend löschen                                                                             |
| offene `trades`                                      | gemeinsamer Vorgang                                               | neutral mit `account_deletion` abbrechen                                | als terminale Historie anonymisieren                                                             |
| terminale `trades`, `trade_items`, `message_threads` | gemeinsame Historie; vor dem Abschluss sehen Admins bei nur einer Bestätigung die Namen beider Beteiligten, die Zahl der Hefte und die Zeitpunkte, nicht die Nachrichten | für Gegenüber neutral als „Gelöschtes Konto“ anzeigen                   | Nutzer-FKs auf `NULL`; vollständig löschen, sobald kein Teilnehmer verbleibt                     |
| vom gelöschten Konto gesendete `messages`            | Freitext und Absender                                             | keine neuen Nachrichten im geschlossenen Tausch                         | Inhalt durch festen Löschhinweis ersetzen, `sender_id` auf `NULL`                                |
| Nachrichten des Gegenübers                           | dessen Freitext                                                   | unverändert                                                             | für das Gegenüber erhalten, solange es Teilnehmer ist                                            |
| eigene `notifications`                               | persönlicher Posteingang                                          | nicht mehr zugänglich                                                   | kaskadierend löschen                                                                             |
| fremde `notifications`                               | optionaler Akteur und technischer Vorgang                         | Löschabbruch nur neutral melden                                         | Akteur durch `NULL` anonymisieren; abhängige ephemere Hinweise kaskadieren                       |
| `trade_completion_confirmations`                     | Teilnehmerbestätigung                                             | bei terminalem Tausch ohne weitere Wirkung                              | kaskadierend löschen                                                                             |
| erhaltene `trade_ratings`                            | Bewertung des Kontos durch Tauschpartner; im Export enthalten     | nicht mehr anzeigen                                                     | kaskadierend löschen                                                                             |
| abgegebene `trade_ratings`                           | Bewertung eines anderen Kontos; im Export enthalten               | weiter im Durchschnitt des bewerteten Kontos                            | `rater_id` auf `NULL`; Werte bleiben ohne Bezug zum gelöschten Konto                             |
| `novel_comments`                                     | öffentlicher Freitext zu einem Roman; im Export enthalten         | nicht mehr anzeigen; Name schon bei privatem Profil ausgeblendet        | kaskadierend löschen                                                                             |
| `novel_ratings`                                      | Sterne zu einem Roman; im Export enthalten, nie namentlich sichtbar | nicht mehr im Durchschnitt                                              | kaskadierend löschen                                                                             |
| eigene `content_reports`                             | Meldung eines Kommentars oder einer erhaltenen Tauschbewertung mit Grund und Erläuterung; im Export enthalten | unverändert; Erläuterung mit der Entscheidung, Rest 180 Tage danach löschen | kaskadierend löschen                                                                             |
| `content_reports` über eigene Kommentare             | Bezug zu Kommentar, Konto und Roman, Prüfsumme des Textes; nicht im Export, weil sie das meldende Mitglied verraten könnten | für Admins als nicht öffentlich gekennzeichnet                          | kaskadierend löschen                                                                             |
| `trade_rating_removals`                              | Vermerk über eine entfernte Tauschbewertung mit Tausch, bewertetem Konto, Admin und Zeitpunkt; für beide Beteiligten im Export | unverändert; Neubewertung bleibt gesperrt                               | mit dem bewerteten Konto oder dem Tausch kaskadierend löschen                                    |
| `feedback_submissions`                               | Freitext und Routenmuster; Konto nur bei erlaubter Rückfrage, E-Mail-Adresse nur bei freiwilliger Angabe ohne Anmeldung | unverändert; Text und Antwortangaben nach der letzten Zustellung löschen, spätestens nach 14 Tagen | mit Kontobezug kaskadierend löschen; Vermerke ohne Kontobezug nach 30 Tagen löschen              |
| `feedback_deliveries`                                | Admin als Empfänger, Status und Fehlerart; keine Adresse          | nicht mehr zustellen                                                    | kaskadierend löschen; sonst nach 30 Tagen                                                        |
| Postfächer der Admins                                | zugestellte Feedback-E-Mails mit Text und gegebenenfalls Antwortadresse | außerhalb von LILLY                                                     | Admins löschen erledigte Meldungen selbst; LILLY hat keinen Zugriff                              |
| Zwischenspeicher der Community-Statistik             | Konto-IDs aktiver Tauschpartner und Zähler                        | Name und Verweis sofort ausblenden                                      | nach höchstens 15 Minuten neu berechnet; keine dauerhafte Ablage                                 |
| `import_jobs.started_by` und `cancel_requested_by`   | Admin-Akteur                                                      | unverändert                                                             | Nutzer-FK auf `NULL`, technischen Lauf behalten                                                  |
| `series_publication_events`, `role_change_events`    | Audit-Akteur beziehungsweise Ziel                                 | unverändert                                                             | Nutzer-FK auf `NULL`, technische Auditentscheidung behalten                                      |
| `content_reports.closed_by`, `trade_rating_removals.removed_by` | Admin, der entschieden hat; eigene Entscheidungen im Export       | unverändert                                                             | Nutzer-FK auf `NULL`, Entscheidung behalten                                                      |
| Backend-Arbeitsspeicher                              | Rate-Limit-Fingerprints, kurzlebiger Zustand                      | normale Zugriffe werden über Kontostatus abgewiesen                     | keine dauerhafte Ablage; Prozessneustart leert den Speicher                                      |
| Browser IndexedDB                                    | Kontodaten, Katalog, private Sammlung mit Kennzahlen, Mutationswarteschlange, Konflikte | auf dem anfordernden Client sofort löschen                              | auf weiteren Clients beim nächsten bestätigten Fehler zum deaktivierten Konto löschen            |
| Browser `localStorage`                               | gewähltes Farbschema ohne Personenbezug; Vermerk zur Sitzung mit interner Kontonummer | Kopien des Kontos für die Offline-Ansicht sperren                       | Farbschema bleibt bis zur Wahl von „System“; der Vermerk bleibt nach dem Abmelden, damit gelöschte Daten nicht wieder erscheinen |
| Browser `sessionStorage`                             | aufgerufene Seite während der Anmeldung mit Google oder GitHub    | nur in diesem Tab; wird bei der Rückkehr gelesen und entfernt           | endet spätestens mit dem Schließen des Tabs                                                      |
| Service Worker / CacheStorage                        | App-Shell und öffentliche Referenzcover                           | alle `lilly-*`-Caches vorsorglich löschen                               | private API-Antworten werden grundsätzlich nicht gecacht                                         |
| Anwendungslogs                                       | technische IDs und Fehlerkategorien                               | keine neuen Inhalte protokollieren                                      | bestehende Betriebsrotation; keine E-Mail, Tokens, Codes, Storage-Keys, Nachrichten-, Kommentar-, Melde- oder Feedbacktexte und kein meldendes Mitglied hinzufügen |
| Datenbank-/Medienbackups                             | historischer Snapshot                                             | reguläre Aufbewahrung maximal 14 Tage                                   | nicht nachträglich verändern; Restore-Ledger vor Freigabe zwingend abspielen                     |
| Restore-Ledger                                       | zufälliger 256-Bit-`erasure_subject`                              | append-only Eintrag unmittelbar vor finaler Löschung                    | getrennt persistent erhalten; niemals durch älteren Snapshot ersetzen; aktuelles Betriebsmodell ausschließlich lokal |

## Sammlungsübertragung und Datenauskunft

Die Feldlisten und Archivstruktur sind im [Auskunftshandbuch](personal-data-export.md)
dokumentiert. Jeder neue nutzerbezogene Speicher benötigt eine bewusste Zuordnung
zur Auskunft oder einen dokumentierten Ausschluss. Es werden keine kompletten
Datenbankzeilen ungeprüft exportiert.

| Neuer Speicher | Personenbezug und Auskunft | Aufbewahrung und Löschung |
| --- | --- | --- |
| `collection_transfer_keys` | Eigene Exemplar-Kennung, Eintragszuordnung und Erstellungszeit; im Export enthalten. Leere Eintragsreferenzen verhindern die Wiederanlage gelöschter oder abgegebener Kopien. | Bis zur Kontolöschung erhalten, dann kaskadierend entfernen. |
| `transfer_jobs` | Eigene Art, Format, Status, Zeiten, Zähler und nicht vertrauliche Fehlercodes werden ausgegeben. | Nach sieben Tagen zur Bereinigung fällig; Dateilöschung muss vorher abgeschlossen sein. Bei Kontolöschung Nutzerreferenz entfernen und nötigen Dateilöschverweis bis zur Bereinigung erhalten. |
| `collection_import_results` | Eigene Datensatznummer, Kennung, Status, Fehlercode und Eintragsreferenz; keine Rohkopien privater Texte. | Mit Auftrag entfernen; bei endgültiger Kontolöschung eigene Ergebnisse unmittelbar löschen. |
| `data_export_subjects` | Interne Zuordnung der im Snapshot beteiligten Konten mit Gültigkeitsstand; nicht als private Kontodaten des Gegenübers exportieren. | Mit Auftrag entfernen; entfernte Partnerreferenzen werden `NULL`. Anonymisierung invalidiert noch abrufbare betroffene Archive. |
| `account_erasure_transfer_jobs` | Interne Auftragskennungen für betroffene Exporte anderer Konten. Die Kontolöschung wartet auf deren Dateibereinigung. | Mit dem Lösch- oder Transferauftrag kaskadierend entfernen. |
| Private Importdatei | Noch gespeicherte aktive eigene Uploads werden der Auskunft beigelegt. | Nach Verarbeitung, Abbruch oder Ablauf der 30-minütigen Vorschau löschen; Fehler retry-fähig behandeln. |
| ZIP und Staging-Dateien in `transfer_data` | Aus den berechtigten eigenen Daten abgeleitete, besonders geschützte Kopien; kein rekursives Beilegen anderer Exportarchive. | ZIP-Zugriff genau 24 Stunden ab Fertigstellung. Danach beziehungsweise bei Kontolöschanforderung sperren und physisch bereinigen. Keine Aufnahme in dauerhafte Medienbackups. |
| Schreib-Leases im Backend | Nur laufende technische Auftragskennungen, keine Inhalte. | Prozesslokal bis zum Ende des Dateiproduzenten; sie verhindern ein Rennen zwischen Erstellung und Bereinigung. |

Auskunftsprojektionen umfassen auch eigene Einwilligungen, Provideridentitäten,
Passkey-Namen und -Zeitpunkte, den Stand des zweiten Faktors, noch gespeichertes Feedback mit
Kontobezug, Sicherheitsereignisse,
Session-Metadaten, bestätigte Offline-Mutationen, Benachrichtigungen, Historie und
administrative Aktivitäten. Gemeinsame Tausch-/Nachrichteninhalte werden nur aus
der Teilnehmerperspektive ausgegeben. Bibliografische Importdetailbefunde und
abgeleitete Katalog-/Match-Fingerprints bleiben technische beziehungsweise
öffentliche Katalogdaten; eigene Akteursbezüge und fachliche Zeiten sind enthalten.

Das Link-Token aus `list_shares` und geheime Werte aus `refresh_tokens`, `password_reset_tokens`,
`account_erasure_recovery_tokens`, `passkey_recovery_tokens`, `passkey_ceremonies`,
`two_factor_credentials`, `two_factor_setups`, `two_factor_recovery_codes`, `two_factor_challenges`,
`oauth_authorization_flows` und `pending_oauth_links` werden nicht ausgegeben. Das gilt auch für
Passwort-Hashes, Credential-IDs, öffentliche Schlüssel und User-Handles von Passkeys,
Anforderungs-Fingerprints, den zufälligen `erasure_subject`, Ledgerdaten und interne
Storage-Schlüssel. Ephemere Sicherheitszustände, Logs mit ausschließlich
technischen Fehlerkategorien und abgeleitete Browser-Caches sind keine zusätzlichen
unverändert kopierten Exportdatensätze. Kommentare und Bewertungen zu Romanen,
Tauschbewertungen und eigene Meldungen sind enthalten. Meldungen anderer über eigene Kommentare fehlen
bewusst: Schon Grund, Erläuterung oder Zeitpunkt könnten das meldende Mitglied verraten. Feedback ohne erlaubte Rückfrage lässt sich keinem Konto zuordnen
und fehlt deshalb im Export.

Das serverseitige Archiv enthält den bestätigten Serverstand. Noch nicht
synchronisierte lokale Browseränderungen sind darin nicht enthalten; beim
Sammlungsimport/-export prüft die Oberfläche ausstehende Mutationen und Konflikte.
Neue private API-Antworten und ZIP-Dateien werden nicht in IndexedDB oder
Service-Worker-Caches geschrieben. Beim Logout oder Nutzerwechsel verwirft der
Client verspätete Antworten anhand der bestehenden Sitzungsversion.

## Gemeinsame Historie und Sichtbarkeit

Abgeschlossene und abgebrochene Tausche gehören beiden Teilnehmern. Deshalb bleibt der sachliche Vorgang für das verbleibende Konto bestehen, verliert aber alle Referenzen und Texte des gelöschten Kontos. Die UI und API verwenden ausschließlich den neutralen Namen „Gelöschtes Konto“. Aus dem verbleibenden Datensatz darf weder E-Mail noch Anzeigename, Profil-ID, Avatar, Ort oder Sammlung des gelöschten Kontos rekonstruierbar sein.

## Backup und Wiederherstellung

Das bestätigte Betriebsmodell sichert ausschließlich lokal, täglich gegen 03:30
Uhr in `Europe/Berlin`, mit maximal 14 Tagen Aufbewahrung. Die Host-Konfiguration
liegt in `.env.operations`. Sicherungen ab Version 2 enthalten zusätzlich
private Konfigurationskopien und die für den Wiederaufbau benötigten
Release-Dateien. Ab Version 3 werden aktuelle Wiederherstellungswerkzeuge getrennt
von der datenbankgebundenen Infrastruktur archiviert. Diese Kopien unterliegen denselben Zugriffsrechten und
Aufbewahrungsfristen wie der Datenbankdump. Ohne erhaltene lokale Dateien besteht
kein Wiederherstellungsnachweis für einen vollständigen Verlust des VPS.

Fehler-E-Mails enthalten nur technische Laufkennung, Zeitpunkt, Sicherungsart
und Fehlerkategorie. Empfänger werden ausdrücklich konfiguriert, ohne eine
Datenbankabfrage zu benötigen. Der lokale Zustellstatus enthält bestätigte
Empfängeradressen und wird nach 14 Tagen gelöscht; Sicherungsinhalte und
Geheimnisse werden weder in diese Meldungen noch in öffentliche Reports übernommen.

Das Live-Ledger liegt in Produktion standardmäßig unter `/opt/lilly/shared/erasure-ledger/account-erasure.log` und im Container unter `/erasure-ledger/account-erasure.log`. Die Backup-Prüfsumme umfasst eine Kopie des Ledgers; die Live-Datei bleibt davon unabhängig. `restore.sh` verweigert einen Restore ohne Live-Ledger und führt vor dem Start der öffentlichen Dienste folgenden fail-closed Replay aus:

```bash
lilly-backend privacy replay-erasure-ledger
```

Der Replay sucht alle im Ledger vermerkten Subjects in einem restaurierten Datenbankstand und führt die Löschung erneut aus. Ein ungültiger Ledger-Eintrag, ein Schreib-/Lesefehler oder ein danach noch erreichbares Subject bricht den Restore ab. Auch der normale Produktionsstart schlägt bei einem fehlenden oder nicht zugreifbaren Live-Ledger fehl; eine leere Datei wird ausschließlich bei der ersten Server-Provisionierung angelegt.

## Prüfkriterien

Die automatisierten Tests müssen mindestens diese Invarianten schützen:

- Deaktivierung, Session-Widerruf, öffentliche Unsichtbarkeit und sieben Tage Karenz erfolgen atomar.
- Ein rechtzeitiger Widerruf stellt Sichtbarkeit wieder her, reaktiviert aber keine abgebrochenen Tausche.
- Finalisierung entfernt das Konto und eigene Daten, anonymisiert gemeinsame Historie und erhält fremde Nachrichtentexte.
- Dateijobs sind dem Löschjob zugeordnet; `completed` ist erst nach der Storage-Phase möglich.
- Ledger-Schreiben ist idempotent, validiert ausschließlich 64-stellige Hex-Subjects und geschieht vor der Datenbanklöschung.
- Restore-Replay ist idempotent und lässt keinen im Ledger aufgeführten Nutzer erreichbar.
- Öffentliche Profile, Avatare, Sammlungen, die Sammlerliste, Statistiken und Matching berücksichtigen nur aktive Konten.
- Die Löschung eines bewertenden Kontos verändert die Durchschnitte anderer Konten nicht.
- Browser-Bereinigung entfernt private IndexedDB-Daten und LILLY-Caches auf allen erreichbaren Clients. Danach
  lädt der Service Worker Programmdateien und Seiten der App neu, ohne Benutzerdaten.

Zusätzlich ist ein Restore aus einem realen Backup regelmäßig in einer isolierten Umgebung zu testen. Das Ergebnis ist erst verwendbar, wenn der Ledger-Replay erfolgreich beendet wurde und die aufgeführten Subjects nicht mehr in `users` vorkommen.
