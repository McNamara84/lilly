# Umsetzungsplan: Auflagen

Stand: 27.12.2026. Der Plan ersetzt das Freitextfeld „Edition oder Auflage“ durch gepflegte Auflagen, damit
LILLY auch Serien mit mehreren Auflagen vollständig abbildet. Die Schritte 1 und 2 sind umgesetzt, die Schritte 3 bis 6
beschreiben noch nicht vorhandene Funktionen.

- [Ziel und Umfang](#ziel-und-umfang)
- [Warum das bisherige Modell nicht reichte](#warum-das-bisherige-modell-nicht-reichte)
- [Zielmodell](#zielmodell)
- [Fachliche Regeln](#fachliche-regeln)
- [Umsetzung in sechs Schritten](#umsetzung-in-sechs-schritten)
- [Auflagen von John Sinclair](#auflagen-von-john-sinclair)
- [Risiken](#risiken)
- [Offene Entscheidungen](#offene-entscheidungen)

## Ziel und Umfang

Nach der Umsetzung können Sammler

- beim Erfassen die Auflage auswählen, statt sie einzutippen,
- ein Heft unter der Nummer finden, die auf ihrer Auflage steht,
- sehen, welche Hefte ihnen in einer bestimmten Auflage fehlen,
- eine bestimmte oder jede Auflage suchen und dafür passende Tauschangebote bekommen,
- einen Roman einmal als gelesen markieren, bewerten und kommentieren, egal in welcher Auflage sie ihn besitzen.

Bei Serien mit nur einer Auflage wie Maddrax ändert sich die Bedienung nicht. Dort erscheint keine Auswahl.

**Zum Umfang gehören** das Datenmodell, alle davon abhängigen Funktionen und die Heftauflagen 2 bis 5 von John Sinclair.

**Nicht zum Umfang gehören**

- neue Serien wie Perry Rhodan; das Modell berücksichtigt aber deren Fälle,
- Taschenbücher, Jubiläumsbände, Classics, Sonder-Editionen und Sammelbände,
- Cover der späteren Auflagen und eine Oberfläche, über die Mitglieder Katalogdaten ergänzen,
- Übernahme alter Freitexte. Es gibt noch keine Produktivdaten, daher entfällt `edition_label` ersatzlos.

## Warum das bisherige Modell nicht reichte

`issues` erlaubte je Serie und Nummer genau ein Heft. Importiert ist die 1. Auflage. Diese Fälle ließen sich damit nicht
abbilden:

| Fall | Beleg |
|---|---|
| Andere Nummer | „Im Nachtclub der Vampire“ ist in der 1. Auflage von John Sinclair Band 1, ab der 2. Auflage Band 51. |
| Anderer Roman | Die 4. Auflage ersetzt sieben Romane, zum Beispiel Band 58 „Das Drachenpaar“ statt „Der Vulkanteufel von Hawaii“. |
| Romane ohne Heft in der 1. Auflage | Band 1–50 der späteren Auflagen erschienen zuerst im Gespenster-Krimi. |
| Zwei Romane in einem Heft | Doppelbände 750–825 der 2. Auflage; bei Perry Rhodan in der 3. und 5. Auflage. |
| Begrenzter Umfang | Die 4. Auflage endet bei Band 218. |

## Zielmodell

```mermaid
erDiagram
    series ||--|{ editions : "hat"
    editions ||--|{ issues : "enthält"
    issues ||--|{ issue_novels : "enthält"
    novels ||--|{ issue_novels : "erscheint in"
    issues ||--o{ collection_entries : "Exemplar von"
    novels ||--o{ novel_reading_status : "gelesen"
    novels ||--o{ novel_ratings : "bewertet"
    novels ||--o{ novel_comments : "kommentiert"
```

| Begriff | Tabelle | Bedeutung |
|---|---|---|
| Roman | `novels` | Die Geschichte, unabhängig von der Ausgabe. Enthält nur Titel und Quellenidentität. |
| Auflage | `editions` | Gehört zu einer Serie. Genau eine ist die Hauptauflage, bei beiden heutigen Serien die 1. Auflage. |
| Heft | `issues` | Auflage und Nummer mit Titel, Autoren, Cover und Datum. Vorhandene IDs bleiben gleich. |
| Inhalt | `issue_novels` | Welche Romane ein Heft in welcher Reihenfolge enthält. |
| Exemplar | `collection_entries` | Verweist wie bisher auf ein Heft und damit auch auf dessen Auflage. |

Titel, Autoren, Schlagwörter und Notizen bleiben am Heft, auch wenn sie sich bei abgeleiteten Auflagen wiederholen. So
funktionieren Suche, Filter und Sortierung unverändert, und jede Auflage kann eigene Titel haben. Jeder Import
schreibt alle Auflagen neu, sodass die Angaben nicht auseinanderlaufen.

### Migration des Datenmodells

[`20261227000002_add_editions_and_novels.sql`](../backend/migrations/20261227000002_add_editions_and_novels.sql) legt für
jede Serie die Hauptauflage `1. Auflage` an, ordnet ihr alle Hefte zu und erzeugt je Heft einen Roman, auch ohne
Quellenidentität. Die Datenbank sichert diese Regeln:

- Eine neue Serie erhält ihre Hauptauflage sofort. Sie lässt sich weder löschen noch umwandeln, eine zweite ist nicht möglich.
- Ein Heft gehört zu einer Auflage seiner eigenen Serie, und jede Nummer kommt je Auflage nur einmal vor.
- `issue_number_end` ist nur bei Doppelbänden gesetzt und größer als `issue_number`.

Tabellen und Spalten beschreibt die [Architektur](architecture.md#421-auflagen-und-romane). Ein Test auf MariaDB 13.1.2 mit
7.001 Heften, davon ein Drittel ohne Quellenidentität, dauerte rund eine Sekunde und ließ alle Heft-IDs unverändert.

## Fachliche Regeln

### Auflage eines Exemplars

`collection_entries` erhält `edition_specified`. Das Feld ersetzt die heutige Bedeutung eines leeren Freitexts:

| Status | `edition_specified = TRUE` | `edition_specified = FALSE` |
|---|---|---|
| vorhanden, doppelt | Auflage bekannt | Auflage unbekannt |
| gesucht | nur diese Auflage | jede Auflage |

- Bei `FALSE` verweist der Eintrag auf das Heft der Hauptauflage. Fehlt der Roman dort, gilt die niedrigste Auflage, die ihn enthält.
- Hat eine Serie nur eine aktive Auflage, ist der Wert immer `TRUE`. Das setzt der Server durch.
- Neue Wünsche gelten bei mehreren Auflagen zunächst für jede Auflage, wie bisher ein leeres Feld.
- Variantcover und Aufkleber gehören in die Notiz. Ein weiteres Textfeld ist nicht nötig.

### Tausch

| Wunsch | Passendes Angebot |
|---|---|
| Bestimmte Auflage | Genau dieses Heft mit bekannter Auflage |
| Jede Auflage | Jedes Heft, das alle Romane des gesuchten Hefts enthält, auch bei unbekannter Auflage |

- Bestimmte Wünsche werden weiterhin vor allgemeinen zugeteilt. Die Zuteilung läuft künftig je Tauschrichtung und nicht mehr je Heft, weil ein Doppelband zu mehreren Wünschen passen kann.
- Beim Abschluss übernimmt der erfüllte Wunsch das erhaltene Heft: `issue_id`, `edition_specified`, Zustand und eine neue freie `copy_number`.
- Weitere Wünsche, die ein Doppelband nebenbei erfüllt, bleiben bestehen. LILLY löscht keine Wünsche ungefragt.

### Fortschritt und Zählung

| Anzeige | Zählt |
|---|---|
| Serienfortschritt | Romane der Hauptauflage, die in irgendeiner Auflage vorhanden sind. Der Nenner bleibt wie heute. |
| Fortschritt einer Auflage | Vorhandene Hefte dieser Auflage. Exemplare unbekannter Auflage zählen hier nicht mit. |
| Lesefortschritt | Gelesene Romane der Hauptauflage |
| Exemplare | Jedes Exemplar einzelner Hefte, unverändert |
| Meistgesuchte Hefte (Community) | Personen je Roman, gleich welche Auflage sie suchen |

### Lesestatus, Bewertung und Kommentare

Sie gelten für den Roman und erscheinen bei jeder Auflage. Bei einem Doppelband zeigt die Heftseite beide Romane mit
eigenem Lesestatus, eigener Bewertung und eigenen Kommentaren.

### Cover

Hefte späterer Auflagen zeigen das Cover der Hauptauflage mit dem Hinweis „Cover der 1. Auflage“. Den Namen liefert die
Auflage, die Antwort nennt dafür die Herkunft des Covers. Gibt es kein Heft in der Hauptauflage, erscheint der vorhandene Platzhalter. Eigene Fotos bleiben davon unberührt.

## Umsetzung in sechs Schritten

Jeder Schritt ist ein eigener Pull Request mit Tests, Dokumentation und aktualisiertem OpenAPI-Vertrag. Die Abnahmekriterien
stehen im jeweiligen Issue. Dort sind auch die neuen Anforderungsnummern vergeben; SV-009 wird mit Schritt 3 neu gefasst.

```mermaid
flowchart LR
    S1[1 Datenmodell] --> S2[2 Romanbezogene Daten]
    S1 --> S3[3 Sammlung und Tausch]
    S1 --> S4[4 Import]
    S3 --> S5[5 Oberfläche]
    S4 --> S5
    S5 --> S6[6 Sinclair-Auflagen]
```

Die Schritte 2, 3 und 4 hängen nur von Schritt 1 ab. Die Belege für Schritt 6 können sofort gesammelt werden.

### Schritt 1: Datenmodell (umgesetzt)

Issue: [#172](https://github.com/McNamara84/lilly/issues/172) (`DI-041`)

Für Nutzer ändert sich nichts. Alle bisherigen Abfragen beziehen sich ausdrücklich auf die Hauptauflage.

- [Migration](#migration-des-datenmodells) mit Hauptauflage und Romanen für den vorhandenen Bestand.
- `backend/src/db/editions.rs` und `backend/src/db/novels.rs` enthalten den Zugriff auf Auflagen und Romane.
- Der Import schreibt Auflage und Roman mit. Der Roman wird zuerst über das vorhandene Heft gefunden, dann über die Quellenidentität, sonst neu angelegt. So bleibt er auch bei umbenannten Wikiseiten derselbe.
- Heft- und Sammlungsantworten enthalten `edition`, `issue_number_end` und `novels`.
- Tests legen Hefte über `backend/src/db/test_fixtures.rs` an.

### Schritt 2: Romanbezogene Daten (umgesetzt)

Issue: [#173](https://github.com/McNamara84/lilly/issues/173) (`SV-012`)

- `novel_reading_status`, `novel_ratings` und `novel_comments` ersetzen die bisherigen Tabellen je Heft. Die Migration übernimmt alle Zeilen über `issue_novels`; Kommentare behalten ihre ID. In `content_reports` steht `comment_novel_id` statt `comment_issue_id`.
- Die Endpunkte adressieren den Roman: `/api/v1/novels/{id}/rating`, `/api/v1/novels/{id}/comments`, `/api/v1/me/novel-ratings/{id}` und `/api/v1/me/reading-status/{novel_id}`. Die bisherigen Adressen je Heft gibt es nicht mehr.
- `backend/src/db/novels.rs` legt an einer Stelle fest, wann ein Roman sichtbar ist und welches Heft für ihn steht. Meldungen und Datenauskunft nennen dieses Heft, vorrangig aus der Hauptauflage.
- Die Heftseite zeigt je Roman Lesestatus, Bewertung und Kommentare. Titel erscheinen dabei nur, wenn ein Heft mehrere Romane enthält.

**Fertig, wenn** derselbe Roman in zwei Auflagen denselben Lesestatus, Durchschnitt und Kommentarstand zeigt und Kontolöschung, Datenauskunft und Meldungen damit getestet sind.

### Schritt 3: Sammlung und Tausch

Issue: [#174](https://github.com/McNamara84/lilly/issues/174) (`SV-013`)

- Migration: `edition_label` aus `collection_entries` sowie beide Label-Snapshots aus `trade_items` entfernen. `collection_entries` erhält `edition_specified`, `trade_items` die Snapshots `edition_specified_snapshot`, `wanted_issue_id_snapshot` und `wanted_edition_specified_snapshot`.
- `normalize_edition_label`, `frontend/src/lib/collection/editions.ts` und alle Freitextfelder löschen.
- Zuteilung in `backend/src/db/trade_matching.rs` nach den [Tauschregeln](#tausch) umbauen. Fingerabdruck, Zusammenfassungen und die Sperren in `lock_reconciliation_users_for_issues` müssen alle Hefte mit demselben Roman einbeziehen.
- Abschluss in `backend/src/services/trades.rs` anpassen. `validate_completion_item` verlangt heute, dass Angebot und Wunsch dasselbe Heft betreffen.
- Fehlende Hefte, Wunschkandidaten und Statistiken nach den [Zählregeln](#fortschritt-und-zählung) rechnen.
- Im Hefteditor (`IssueDetailSheet.svelte` und `issues/[id]`) ein Auswahlfeld „Auflage“ anzeigen, sobald der Roman in mehreren aktiven Auflagen vorliegt. Es nennt Auflage, Nummer und Erkennungsmerkmal, etwa „2. Auflage, Band 58, grüner Rand“. Dazu kommt „Auflage unbekannt“ oder bei Wünschen „Jede Auflage“.
- Beim Wechsel der Auflage zieht ein Exemplar samt Fotos und Notiz auf das andere Heft um und erhält dort die kleinste freie Exemplarnummer. Reservierte Exemplare bleiben gesperrt.
- Geteilte Listen, öffentliche Sammlungen und Tauschkarten zeigen den Auflagennamen. Die Einstellung `show_edition` bleibt.
- Übertragungsformat auf Version 2 anheben: `edition` (Schlüssel, ohne Angabe die Hauptauflage) und `edition_specified` ersetzen `edition_label`. Dateien der Version 1 werden mit verständlicher Meldung abgelehnt.
- Offline: `DATABASE_VERSION` und `schema_version` erhöhen und den lokalen Bestand einmalig neu laden. `queue.ts` und `types.ts` übernehmen die neuen Felder.

**Fertig, wenn** es kein Freitextfeld für Auflagen mehr gibt und Tests jede Zeile der Tauschregeln, den Abschluss mit anderem Heft, den Auflagenwechsel sowie Offline- und Dateiübertragung abdecken.

### Schritt 4: Import weiterer Auflagen

Issue: [#175](https://github.com/McNamara84/lilly/issues/175) (`DI-042`)

- `importer-core` erhält `EditionPlan`: Schlüssel, Name, Erkennungsmerkmal, Quellseite und Abschnitte. Ein Abschnitt nennt Nummernbereich, ersten Roman, Romane je Heft und Ausnahmen. Der Kern bleibt frei von Seriennamen.
- `WikiAdapter` bekommt zwei Methoden mit Standardverhalten, sodass Adapter mit einer Auflage unverändert bleiben:
  - `editions()` liefert die weiteren Auflagen.
  - `fetch_additional_novel()` liefert Romane, die in der Hauptauflage fehlen. Mehrere Auflagen können denselben Roman enthalten.
- Der Import verarbeitet zuerst die Hauptauflage wie heute. Danach baut er die weiteren Hefte aus den bereits geladenen Daten, ohne jeden Roman erneut abzurufen. Scheitert eine weitere Auflage, bleibt die Hauptauflage gültig.
- Abgeleitete Hefte erhalten eine feste Quellenidentität aus Auflage und Nummer, etwa `JS_Romanhefte#2-58`. Ihr Datum bleibt leer, solange keine Quelle es nennt.
- `import_job_results` und `import_job_errors` führen den Auflagenschlüssel, damit gleiche Nummern nicht kollidieren.
- Die Meldung über Hefte, die in der Quelle fehlen, die Gesamtzahl der Serie und die Zuordnung vorhandener Hefte nach Nummer gelten in `backend/src/services/import.rs` seit Schritt 1 nur für die Hauptauflage. Weitere Auflagen brauchen eine eigene Zuordnung.
- Vollständigkeitsprüfung erweitern: Jede Nummer der Auflage hat mindestens einen Roman, jeder Roman existiert, keiner kommt doppelt vor, und jede Ausnahme nennt ihre Quelle.
- Admins geben jede weitere Auflage einzeln frei, so wie heute eine Serie (DI-009).
- Das Beispielmodul bekommt eine 2. Auflage mit Verschiebung, Ersatzroman und Doppelband sowie eine 3. Auflage mit demselben Ersatzroman. Damit prüft die CI alle Fälle ohne echtes Wiki.

**Fertig, wenn** der Import des Beispielmoduls alle drei Auflagen anlegt, ein zweiter Lauf nichts ändert und eine fehlerhafte Auflage verborgen bleibt.

### Schritt 5: Oberfläche für mehrere Auflagen

Issue: [#176](https://github.com/McNamara84/lilly/issues/176) (`SV-014`)

- Umschalter für die Auflage auf der Serienseite, im Heftraster und bei „Wünsche hinzufügen“. Die Auswahl steht in der Adresse, zum Beispiel `?edition=2`. Bei nur einer aktiven Auflage fehlt er.
- `GET /api/v1/series/{slug}/issues`, die Sammlung, fehlende Hefte und Wunschkandidaten nehmen den Parameter `edition` an. Ohne Angabe gilt die Hauptauflage; eigene Exemplare erscheinen aus allen Auflagen.
- Die Heftseite nennt unter „Auch erschienen als“ die anderen Auflagen mit Nummer.
- Im Raster der Hauptauflage bekommt ein Roman, der nur in einer anderen Auflage vorhanden ist, eine eigene Kennzeichnung mit Text und Symbol, nicht nur über die Farbe.
- Fortschritt zusätzlich je Auflage anzeigen, von der mindestens ein Exemplar vorhanden ist.
- Nummernsuche: Treffer nennen immer die Auflage, weil „Band 58“ mehrdeutig ist.

**Fertig, wenn** ein Browserablauf Erfassen, Umschalten, Fehlliste, Wunsch für jede Auflage und Tausch mit dem Beispielmodul abdeckt, auch mobil, per Tastatur und offline.

### Schritt 6: Auflagen von John Sinclair freigeben

Issue: [#177](https://github.com/McNamara84/lilly/issues/177) (`DI-043`)

- Auflagenplan im Adapter hinterlegen, Belege nach dem [nächsten Abschnitt](#auflagen-von-john-sinclair) prüfen und den Prüfbericht einchecken.
- Vollimport in der [lokalen Abnahmeumgebung](mvp-import-acceptance.md), danach jede Auflage einzeln freigeben.
- Leistungsabnahme für Offline-Bestand und Sammlungssuche mit der größeren Heftzahl wiederholen.
- Anforderungen, Architektur, Tauschregeln und die Adapter-Anleitung abschließend abgleichen. Letztere beschreibt Nachdrucke heute als eigene Serie.

**Fertig, wenn** jeder offene Punkt geklärt ist oder die in der Liste genannte Folge gilt.

## Auflagen von John Sinclair

Die Angaben stammen aus dem Gruselroman-Wiki ([Auflagen](https://www.gruselroman-wiki.de/index.php?title=JS_Die_verschiedenen_Auflagen),
[Ersatz-Romane](https://www.gruselroman-wiki.de/index.php?title=JS-Ersatz-Romane)) und aus der
[Wikipedia](https://de.wikipedia.org/wiki/Geisterj%C3%A4ger_John_Sinclair).

| Auflage | Bände | Zeitraum | Erkennungsmerkmal | Hefte |
|---|---|---|---|---|
| 1. | 1 – fortlaufend | seit 17.01.1978 | schwarzer Rand | aus dem Wiki |
| 2. | 1–749 | 25.08.1980–26.06.1990 und 11.06.1996–19.03.2002 | grüner Rand | 749 |
| 2., Sammler-Ausgabe | 750–825, Doppelbände | 26.03.2002–26.08.2003 | zwei Romane je Heft | 38 |
| 3. | 1–448 | 12.03.1985–02.07.1996 | blauer Rand | 448 |
| 4. | 1–218 | 10.09.1991–02.07.1996 | lila oder dunkelroter Rand | 218 |
| 5., Sammler-Edition | 1–140 | 09.07.1996–13.11.2001 | Taschenheft, schwarzer Rand | 140 |

Das ergibt höchstens 1.593 zusätzliche Hefte und 57 zusätzliche Romane.

**Ableitung:**

- Band 1–50 sind die Sinclair-Romane aus dem Gespenster-Krimi (GK) in der Reihenfolge ihres Erscheinens.
- Ab Band 51 ergibt die Bandnummer minus 50 das Heft der 1. Auflage.
- In der 4. und 5. Auflage sind die Bände 58, 60, 65, 70, 72, 75 und 78 durch neue Romane ersetzt. Die 2. und 3. Auflage enthalten dort noch die ursprünglichen Romane.

**Nicht enthalten:** Band 826–870 der 2. Auflage („John Sinclair Spezial“), weil sie andere Geschichten enthalten. Eine
Zuordnung dieser Bände fehlt bisher.

### Bestätigte Bände

Angaben des Projektinhabers vom 27.12.2026:

| Auflage | Band | Roman | Folge |
|---|---|---|---|
| 2. | 12 | „Die teuflischen Schädel“ (GK 066) | Es gilt die Reihenfolge des Erscheinens. „Der Unheimliche von Dartmoor“ (GK 163) ist damit Band 38 und nicht Band 12 wie im Wiki. |
| 3. | 55 | „Der Mörder mit dem Januskopf“ (1. Auflage, Band 5) | Die Verschiebung um 50 gilt auch für die 3. Auflage. |
| 5. | 58 | „Das Drachenpaar“ | Die 5. Auflage übernimmt die Ersatzromane der 4. Auflage. |

Aus der Reihenfolge des Erscheinens folgen auch zwei im Wiki unklare Positionen: GK 031 ist Band 5, GK 205 ist Band 48.

### Vor der Freigabe zu klären

| Punkt | Solange offen |
|---|---|
| Gilt die Verschiebung auch für die Doppelbände? 750/751 müsste dann „Assungas Zaubermantel“ und „Draculas Blutgemach“ enthalten, 824/825 „Baphomets böse Brut“ und „Lady Luzifer“. | Doppelbände weglassen |
| Datum der Bände 75 und 78 der 4. Auflage: Beide Quellen nennen den 02.11.1993. Der Wochenrhythmus, der zu allen anderen bekannten Daten von Band 58 bis 218 passt, ergibt 05.10. und 26.10.1993. | Datum leer lassen |
| Abweichende Titel späterer Auflagen: Eine Quelle fehlt. | Titel der Erstveröffentlichung anzeigen |

Als Beleg dienen eigene Hefte, Coverfotos oder Bibliothekseinträge. Je Auflage werden mindestens der erste und letzte
Band, die Bände 12, 38, 50, 51 und 58 sowie fünf zufällige Bände geprüft, in der 5. Auflage außerdem ein zweiter
Ersatzroman. Widerspricht eine Stichprobe der Ableitung, bleibt die Auflage gesperrt.

## Risiken

| Risiko | Gegenmaßnahme |
|---|---|
| Eine vergessene Abfrage mischt Auflagen, etwa bei Gesamtzahlen. | Beispielmodul mit mehreren Auflagen und gleichen Nummern läuft ab Schritt 4 in jedem CI-Lauf. |
| Der Offline-Bestand wächst um etwa die Hälfte. | Leistungsabnahme vor Schritt 6; bei Bedarf nur Auflagen laden, die jemand sammelt. |
| Tauschabgleich wird durch die Romansuche langsamer. | Index `(novel_id, issue_id)` und Messung mit dem vorhandenen Leistungsbestand. |
| Falsche Ableitung erzeugt falsche Katalogdaten. | Auflagen bleiben bis zur Prüfung gesperrt; der Adapter nennt für jede Regel die Quelle. |
| Eine ältere Version startet nach der Migration nicht mehr. | Vor der Alpha vertretbar. In den Pull Requests zu Schritt 2 und 3 ausdrücklich nennen. |

## Offene Entscheidungen

| Frage | Vorschlag |
|---|---|
| Vor oder nach der Alpha? | Mindestens Schritt 1 bis 3 vorher, weil sie gespeicherte Daten, API und Dateiformat ändern. Schritt 4 bis 6 sind Ergänzungen und können folgen. |
| Welcher Alpha-Termin gilt? | Der Meilenstein nennt den 31.12.2026, die Versionshinweise den 08.02.2027. Vor dem Start angleichen. |
| API-Version | `/api/v1` ohne Übergangsphase ändern. Einziger bekannter Client ist die eigene Oberfläche, und die Alpha ist noch nicht erschienen. |
