# Community: Sammlungen entdecken, Statistik, Kommentare und Bewertungen

Dieses Dokument beschreibt CO-002, CO-004, CO-005, CO-006, SV-012, TA-007 und TA-008 (Issues #52, #54,
#55, #168, #173, #36 und #170). Die Endpunkte stehen im [API-Vertrag](openapi.json), die Umsetzung in
`backend/src/services/community.rs`, `backend/src/services/novel_reviews.rs`,
`backend/src/services/trade_ratings.rs` und `backend/src/services/reports.rs`.

## Öffentliche Sammlungen entdecken

`GET /api/v1/users` und `/explore` führen ausschließlich Mitglieder, die **Profil und Sammlung**
öffentlich gestellt haben und deren Konto aktiv ist. Sichtbar sind Anzeigename, Avatar, Standort,
Zahl der verschiedenen Hefte und die durchschnittlichen Tauschbewertungen.

| Profil | Sammlung | In der Liste | `/users/{id}` | `/users/{id}/collection` |
| --- | --- | --- | --- | --- |
| öffentlich | öffentlich | ja | sichtbar | sichtbar |
| öffentlich | privat | nein | sichtbar | `404` |
| privat | öffentlich | nein | `404` | sichtbar |
| privat | privat | nein | `404` | `404` |

- Die Liste wird bei jedem Aufruf aus der Datenbank gelesen und nicht zwischengespeichert. Eine
  zurückgenommene Freigabe wirkt daher sofort, auch für direkte Links.
- Private, gelöschte und unbekannte Konten antworten gleich (`404`).
- `q` durchsucht nur den Anzeigenamen. `sort` ist `collection_size` (Standard) oder `display_name`;
  bei gleichem Wert entscheidet die ältere Konto-ID.
- Öffentliche Sammlungen zeigen nach BN-004 auch die persönlichen Heftnotizen. Die
  Profileinstellungen warnen vor der Freigabe. E-Mail-Adresse, Fotos und Anmeldedaten sind nie
  enthalten, auch nicht in der Liste.

## Statistik

`GET /api/v1/community/statistics` und `/explore/statistics` zeigen drei Summen und drei
Ranglisten. Die Antwort enthält unter `rules` alle Grenzwerte, die Oberfläche nennt sie bei jeder
Rangliste.

| Kennzahl | Berechnung | Zeitraum |
| --- | --- | --- |
| `totals.collectors` | Konten mit mindestens einem vorhandenen Heft (`owned` oder `duplicate`) | aktueller Stand |
| `totals.copies` | alle vorhandenen Exemplare dieser Konten, einschließlich doppelter | aktueller Stand |
| `totals.completed_trades` | abgeschlossene Tausche | seit dem Start |
| `popular_series` | Konten mit mindestens einem vorhandenen Heft der Serie; jedes Konto zählt einmal je Serie | aktueller Stand |
| `wanted_issues` | Konten, die den Roman suchen, gleich in welcher Auflage; mehrere Wünsche eines Kontos zählen einmal. Genannt wird das Heft der Hauptauflage, wenn es eines gibt | aktueller Stand |
| `active_traders` | abgeschlossene Tausche je beteiligtem Konto | letzte 90 Tage nach `completed_at` |

**Aktualisierung:** Der erste Aufruf nach Ablauf von 15 Minuten berechnet alle Werte neu,
`generated_at` nennt den Zeitpunkt in UTC. Namen in der Rangliste der Tauschpartner werden
dagegen bei jedem Aufruf geprüft. Nach einem Neustart des Backends wird sofort neu berechnet.

**Was nicht zählt:**

- gelöschte und deaktivierte Konten, auch während der Karenzzeit;
- inaktive Serien mit ihren Heften;
- vorgeschlagene, angenommene und abgebrochene Tausche;
- entfernte Wünsche sowie Wünsche, die ein angenommener Tausch bereits reserviert;
- Tauschangebote. Sie fließen in keine Kennzahl ein, inaktive Angebote können daher nichts
  verfälschen.

**Datenschutz:** Private Sammlungen und Wunschlisten zählen nur in den Summen mit. Serien und
Hefte erscheinen erst ab drei Konten, damit eine Zahl nicht auf eine einzelne Person schließen
lässt. Aktive Tauschpartner werden nur bei öffentlichem Profil genannt; sonst ist `member` leer
und die Oberfläche zeigt „Mitglied mit privatem Profil“.

**Reihenfolge:** Gleiche Werte teilen sich einen Rang, der nächste Rang zählt weiter (1, 2, 2, 4).
Innerhalb eines Rangs stehen Serien nach Name, Hefte nach Serie und Nummer, Mitglieder nach Name
und danach anonyme Einträge. Eine Rangliste endet nach zehn Einträgen. Leere Ranglisten sind leere
Listen, keine Fehler.

## Tauschbewertungen

Nach einem abgeschlossenen Tausch kann jede Seite die andere freiwillig bewerten. Beide Werte
reichen von 1 (sehr schlecht) bis 5 (sehr gut):

| Feld | Frage |
| --- | --- |
| `reliability` | Wurden Absprachen eingehalten, Nachrichten beantwortet und wie vereinbart verschickt? |
| `condition_accuracy` | Entsprachen die erhaltenen Hefte dem angegebenen Zustand? |

- `PUT /api/v1/me/trades/{trade_id}/rating` legt die eigene Bewertung an oder ändert sie,
  `DELETE` zieht sie zurück. Pro Tausch und Seite gibt es höchstens eine Bewertung.
- Vor dem Abschluss antwortet die API mit `409 trade_not_completed`, bei gelöschtem Gegenüber mit
  `409 trade_partner_deleted`. Unbeteiligte erhalten `404`. Wer bewertet wird, ergibt sich aus dem
  Tausch; eine Selbstbewertung ist deshalb nicht möglich.
- Das Gegenüber sieht die erhaltene Bewertung beim Tausch, kann sie aber nicht ändern.
- `rating_summary` enthält Anzahl und Durchschnitte mit einer Nachkommastelle, ausschließlich aus
  abgeschlossenen Tauschen. Ohne Bewertung sind die Durchschnitte leer statt null.

**Sichtbarkeit:** Passende und aktuelle Tauschpartner sehen die Durchschnitte immer, auch bei
privatem Profil, weil sie für die Entscheidung über einen Tausch gedacht sind. Öffentlich
erscheinen sie nur mit öffentlichem Profil. Wer welche Bewertung abgegeben hat, sehen nur die
beiden Beteiligten.

**Löschung:** Mit einem Konto verschwinden alle Bewertungen, die es erhalten hat. Bewertungen, die
es abgegeben hat, bleiben ohne Bezug zum Konto erhalten, damit sich die Durchschnitte anderer
nicht ändern. Durchschnitte werden nie gespeichert, sondern immer aus den vorhandenen Bewertungen
berechnet. Eine zurückgezogene Bewertung fehlt daher sofort.

**Moderation:** Das bewertete Mitglied kann eine Bewertung beim Tausch melden, Admins entscheiden
darüber. Der Ablauf steht unter [Meldungen und Moderation](#meldungen-und-moderation).

## Kommentare und Bewertungen zu Romanen

Bewertungen und Kommentare gehören zum Roman, nicht zum einzelnen Heft. Die Heftseite `/issues/[id]` zeigt
deshalb in jeder Auflage denselben Sterne-Durchschnitt und dieselben Kommentare. Enthält ein Heft mehrere
Romane, stehen sie dort je Roman getrennt, mit dessen Titel in der Überschrift. Lesen geht ohne Anmeldung,
Schreiben nur angemeldet und mit Internetverbindung.

`{id}` ist die ID des Romans; Heftantworten nennen sie unter `novels`. Erreichbar sind Romane, die in
mindestens einem Heft einer aktiven Auflage einer aktiven Serie stehen.

**Sterne:** `PUT /api/v1/me/novel-ratings/{id}` speichert 1 bis 5 ganze Sterne, `DELETE` entfernt
sie. Pro Mitglied und Roman gibt es höchstens eine Bewertung; eine neue ersetzt die alte.
`GET /api/v1/novels/{id}/rating` nennt immer Anzahl und Durchschnitt (eine Nachkommastelle) sowie
die eigene Bewertung. Ohne Bewertung ist der Durchschnitt leer statt null. Wer wie bewertet hat,
zeigt LILLY niemandem.

**Kommentare:** `GET /api/v1/novels/{id}/comments` liefert die neuesten zuerst, 20 je Seite.
`POST` legt einen Kommentar an, `PUT` und `DELETE` auf `/api/v1/me/novel-comments/{id}` ändern und
löschen den eigenen.

- Ein Kommentar hat 1 bis 2.000 Unicode-Zeichen ohne umgebende Leerzeichen. Mehrere Kommentare je
  Roman sind erlaubt, Antworten auf Kommentare gibt es nicht.
- Der Text wird unverändert gespeichert und ausschließlich als reiner Text angezeigt. HTML, Skripte
  und Links bleiben sichtbare Zeichen.
- `client_comment_id` ist eine UUID des Clients. Eine wiederholte Anfrage liefert den vorhandenen
  Kommentar mit `200`, statt ihn doppelt anzulegen. Dieselbe Kennung bei einem anderen Roman führt
  zu `409 comment_key_reused`.
- Ein geänderter Text trägt den Zeitpunkt der Änderung (`edited_at`). Frühere Fassungen werden nicht
  gespeichert.
- Fremde und unbekannte Kommentare sowie Romane ausgeblendeter Serien antworten mit `404`. Den
  eigenen Kommentar kann man auch bei einer ausgeblendeten Serie löschen.

**Sichtbarkeit:** Der Text ist öffentlich. Anzeigename und Avatar erscheinen nur bei öffentlichem
Profil, sonst steht dort „Mitglied mit privatem Profil“. Das gilt auch gegenüber Admins und wirkt
mit dem nächsten Aufruf. Das Formular weist vor dem Absenden darauf hin.

**Löschung:** Mit der Löschanforderung verschwinden Kommentare und Bewertungen des Kontos sofort aus
Anzeige und Durchschnitt, nach der Karenzzeit werden sie endgültig gelöscht. Ein Widerruf macht sie
wieder sichtbar. Durchschnitte werden nie gespeichert, sondern immer aus den Bewertungen aktiver
Konten berechnet, und bleiben dadurch richtig.

**Moderation:** Admins entfernen fremde Kommentare direkt auf der Heftseite
(`DELETE /api/v1/admin/novel-comments/{id}`). Der Text wird endgültig gelöscht, das Protokoll nennt
nur die IDs von Admin und Kommentar. Fremde Texte ändern können auch Admins nicht. Sterne bleiben von
der Moderation unberührt. Mitglieder können fremde Kommentare melden, siehe
[Meldungen und Moderation](#meldungen-und-moderation).

## Meldungen und Moderation

| | Kommentar | Tauschbewertung |
| --- | --- | --- |
| Wer meldet? | jedes angemeldete Mitglied, außer beim eigenen Kommentar | nur das bewertete Mitglied |
| Wo? | auf der Heftseite | beim Tausch |
| Gründe | `insult`, `spam`, `personal_data`, `illegal`, `spoiler`, `other` | `unrelated`, `retaliation`, `pressure`, `mistake`, `other` |
| Endpunkt | `POST /api/v1/novel-comments/{id}/reports` | `POST /api/v1/me/trades/{trade_id}/rating/reports` |

- Eine Erläuterung mit höchstens 500 Zeichen ist freiwillig. Sie wird nur als reiner Text angezeigt.
- Je Mitglied und Inhalt gibt es höchstens eine offene Meldung, sonst antwortet die API mit
  `409 already_reported`. `RATE_LIMIT_REPORT` begrenzt beide Arten zusammen je Konto.
- Ausgeblendete, gelöschte und unbekannte Kommentare antworten gleich mit `404`, ebenso fremde Tausche
  und Tausche ohne erhaltene Bewertung.
- Gemeldete Inhalte bleiben sichtbar und zählen weiter, bis ein Admin entscheidet.

**Prüfung:** Unter `/admin/reports` stehen die offenen Meldungen, die ältesten zuerst, mehrere
Meldungen zum selben Kommentar zusammen. Die Admin-Navigation nennt die Anzahl.

- Bei einem Kommentar sehen Admins Text, Roman, Gründe, Erläuterungen und Zeitpunkte. Der Link führt zu einem
  Heft mit diesem Roman, vorrangig in der Hauptauflage. Wer gemeldet hat,
  steht nicht dabei. Auch wer den Kommentar geschrieben hat, wird hier nicht genannt.
- Bei einer Tauschbewertung sehen sie beide Werte, die Namen beider Beteiligten, Status und
  Abschluss des Tauschs. Private Nachrichten sehen sie nicht.
- Eine schlechte, aber ehrliche Bewertung ist kein Grund zum Entfernen. Werte ändern können Admins
  nicht.
- Betrifft eine Meldung den eigenen Kommentar oder die eigene Bewertung eines Admins, sollte ein anderer
  Admin entscheiden. Das ist eine Absprache, LILLY erzwingt sie nicht.

**Entscheidung:** „Entfernen“ löscht den Inhalt, „Inhalt behalten“ weist die Meldung zurück. Beides
schließt alle offenen Meldungen zum selben Inhalt. Das direkte Entfernen auf der Heftseite schließt
sie ebenfalls. War ein anderer Admin schneller, antwortet die API mit `409 report_closed`.

- **Kommentar:** Niemand wird benachrichtigt. Wer ihn geschrieben hat, erfährt nicht, wer ihn gemeldet
  hat.
- **Tauschbewertung:** Das bewertete Mitglied erhält eine Benachrichtigung und sieht das Ergebnis beim
  Tausch. Nach dem Entfernen stimmen Anzahl und Durchschnitte sofort. Das andere Mitglied kann diesen
  Tausch nicht noch einmal bewerten (`409 trade_rating_removed`) und sieht beim Tausch den Grund dafür.

**Änderungen nach der Meldung:** LILLY speichert keinen früheren Text, sondern nur eine Prüfsumme.
Admins sehen damit, dass der Inhalt seit der Meldung geändert wurde. Löscht das Mitglied den Kommentar
oder zieht es die Bewertung zurück, bleibt die Meldung offen und lässt sich nur noch abschließen.
Bewertungen eines gelöschten Kontos lassen sich weiterhin melden.

**Aufbewahrung:** Die Erläuterung wird mit der Entscheidung gelöscht, die übrige Meldung 180 Tage
danach. Offene Meldungen bleiben bis zur Entscheidung. Der Vermerk über eine entfernte Bewertung
(`trade_rating_removals`) mit den IDs von Admin, Tausch und bewertetem Mitglied bleibt, solange Tausch
und Konto bestehen. Eine Bewertung hat keine eigene ID, sondern gehört eindeutig zu Tausch und
bewertetem Mitglied. Protokolle nennen nur IDs, nie Texte oder das meldende Mitglied. Löschung und
Auskunft stehen im [Dateninventar](privacy-data-inventory.md).
