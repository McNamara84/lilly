# Community: Sammlungen entdecken, Statistik, Kommentare und Bewertungen

Dieses Dokument beschreibt CO-002, CO-004, CO-005 und TA-007 (Issues #52, #54, #55 und #36). Die
Endpunkte stehen im [API-Vertrag](openapi.json), die Umsetzung in
`backend/src/services/community.rs`, `backend/src/services/issue_reviews.rs` und
`backend/src/services/trade_ratings.rs`.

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
| `wanted_issues` | Konten, die das Heft auf der Wunschliste haben; mehrere Editionen eines Hefts zählen einmal | aktueller Stand |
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

**Moderation:** Bewertungen enthalten keinen Freitext. Eine Moderationsoberfläche gibt es deshalb
nicht. Entfernt ein Betreiber eine missbräuchliche Zeile aus `trade_ratings`, stimmen die
Durchschnitte ohne weitere Schritte.

## Kommentare und Bewertungen zu Heften

Die Heftseite `/issues/[id]` zeigt für Hefte aktiver Serien den Sterne-Durchschnitt und die
Kommentare. Lesen geht ohne Anmeldung, Schreiben nur angemeldet und mit Internetverbindung.

**Sterne:** `PUT /api/v1/me/issue-ratings/{id}` speichert 1 bis 5 ganze Sterne, `DELETE` entfernt
sie. Pro Mitglied und Heft gibt es höchstens eine Bewertung; eine neue ersetzt die alte.
`GET /api/v1/issues/{id}/rating` nennt immer Anzahl und Durchschnitt (eine Nachkommastelle) sowie
die eigene Bewertung. Ohne Bewertung ist der Durchschnitt leer statt null. Wer wie bewertet hat,
zeigt LILLY niemandem.

**Kommentare:** `GET /api/v1/issues/{id}/comments` liefert die neuesten zuerst, 20 je Seite.
`POST` legt einen Kommentar an, `PUT` und `DELETE` auf `/api/v1/me/issue-comments/{id}` ändern und
löschen den eigenen.

- Ein Kommentar hat 1 bis 2.000 Unicode-Zeichen ohne umgebende Leerzeichen. Mehrere Kommentare je
  Heft sind erlaubt, Antworten auf Kommentare gibt es nicht.
- Der Text wird unverändert gespeichert und ausschließlich als reiner Text angezeigt. HTML, Skripte
  und Links bleiben sichtbare Zeichen.
- `client_comment_id` ist eine UUID des Clients. Eine wiederholte Anfrage liefert den vorhandenen
  Kommentar mit `200`, statt ihn doppelt anzulegen. Dieselbe Kennung bei einem anderen Heft führt
  zu `409 comment_key_reused`.
- Ein geänderter Text trägt den Zeitpunkt der Änderung (`edited_at`). Frühere Fassungen werden nicht
  gespeichert.
- Fremde und unbekannte Kommentare sowie Hefte ausgeblendeter Serien antworten mit `404`. Den
  eigenen Kommentar kann man auch bei einer ausgeblendeten Serie löschen.

**Sichtbarkeit:** Der Text ist öffentlich. Anzeigename und Avatar erscheinen nur bei öffentlichem
Profil, sonst steht dort „Mitglied mit privatem Profil“. Das gilt auch gegenüber Admins und wirkt
mit dem nächsten Aufruf. Das Formular weist vor dem Absenden darauf hin.

**Löschung:** Mit der Löschanforderung verschwinden Kommentare und Bewertungen des Kontos sofort aus
Anzeige und Durchschnitt, nach der Karenzzeit werden sie endgültig gelöscht. Ein Widerruf macht sie
wieder sichtbar. Durchschnitte werden nie gespeichert, sondern immer aus den Bewertungen aktiver
Konten berechnet, und bleiben dadurch richtig.

**Moderation:** Admins entfernen fremde Kommentare direkt auf der Heftseite
(`DELETE /api/v1/admin/issue-comments/{id}`). Der Text wird endgültig gelöscht, das Protokoll nennt
nur die IDs von Admin und Kommentar. Fremde Texte ändern können auch Admins nicht. Eine Meldefunktion
gibt es nicht. Sterne bleiben von der Moderation unberührt.
