# Importquellen und Mappingvertrag

## Verbindliche Quellen

| Adapter | `source_key` | Erlaubter Host | Serien-Quell-ID | Indexseite |
|---|---|---|---|---|
| `maddrax` | `maddraxikon` | `de.maddraxikon.com` | `Hauptseite` | `https://de.maddraxikon.com/wiki/Hauptseite` |
| `john-sinclair` | `gruselroman-wiki` | `www.gruselroman-wiki.de` | `JS_Romanhefte` | `https://www.gruselroman-wiki.de/index.php?title=JS_Romanhefte` |

Serien und Hefte erhalten neben der klickbaren Quell-URL immer `source_key` und `source_record_id`. Importdaten werden nur akzeptiert, wenn die URL HTTPS verwendet, der Host exakt zum Adapter passt und die Quell-ID nicht leer ist. Damit kann ein Adapter keine Daten einer fremden Quelle in eine bestehende Serie schreiben.

## Feldzuordnung

| Zielfeld | Maddraxikon | Gruselroman-Wiki |
|---|---|---|
| Heftnummer | angeforderter Redirect `Quelle:MX{n}` | kanonische Nummer im Linkziel der Übersicht `JS_Romanhefte` |
| Titel | Infoboxfeld `Titel` | Titel des kanonischen Übersichtslinks |
| Autor(en) | Infoboxfeld `Autor` | Detailfeld `Autoren`, Fallback auf Übersicht |
| Ersterscheinung | Infoboxfeld `Erscheinungsdatum` | Detailfeld `Erscheinungsdatum`, Fallback auf Übersicht |
| Teilposition | Marker `Teil n von m` in `Besonderes` | Feld `Teil` oder Übersichtsspalte |
| Coverzeichner | `Titelbildzeichner` | `Cover`/`Coverzeichner`, Fallback auf Übersicht |
| Quell-ID | stabiler Redirect `Quelle:MX{n}` | vollständiger kanonischer Seitentitel, z. B. `JS 1000 - Das Schwert des Salomo` |
| Quell-URL | Zielseite aus der Parse-Antwort | URL des kanonischen Seitentitels |

Pflichtfelder sind Heftnummer, Titel, mindestens ein Autor und vollständige Provenienz. Das Ersterscheinungsdatum ist optional, weil es in den Wikis teilweise (noch) nicht gepflegt ist; ein Heft ohne Datum wird ohne `published_at` importiert und bei einem späteren Lauf nachgezogen. Leere Angaben und die ausdrücklichen Unbekannt-Marker aus einem oder mehreren Fragezeichen (`?`, `??????`), `-`, `–`, `—` und `unbekannt` gelten als fehlend. Andere vorhandene Angaben müssen ein gültiges Kalenderdatum ergeben; sie dürfen nicht stillschweigend zu `null` werden. Ein ungültiger Wert in der John-Sinclair-Übersicht blockiert die Quellliste, ein ungültiger Detailwert das betroffene Heft. Listen werden getrimmt, geleert, dedupliziert und deterministisch sortiert. Ungültige Teilpositionen oder fehlende Pflichtfelder erzeugen einen recordbezogenen Fehler; ein bereits gespeicherter Stand bleibt dabei unverändert.

## Vollständige Synchronisation

Jeder manuelle und geplante Lauf liest die aktuelle Quellliste vollständig und vergleicht jedes gemeldete Heft kanonisch mit MariaDB. Das Ergebnis ist genau eine der Kategorien `created`, `updated`, `unchanged`, `skipped` oder `failed`. Zukünftige Hefte werden zentral als `skipped` gezählt. Hefte, die nur lokal vorkommen, werden protokolliert, aber weder gelöscht noch deaktiviert.

Die Reihenfolge von Autoren, Coverzeichnern, Schlagworten und Notizen beeinflusst diesen
Vergleich nicht. Ihre Schreibweisen einschließlich Großschreibung und Akzenten bleiben
jedoch exakt erhalten. Die Migration `20261031000001_preserve_source_metadata_spelling`
stellt dafür die Eindeutigkeit der Wörterbuchfelder auf binären Vergleich um; vorhandene
Heft-IDs und Verknüpfungen bleiben erhalten. Ein anschließender Vollimport korrigiert
Schreibweisen, die zuvor durch die sprachabhängige Eindeutigkeitsprüfung zusammengefasst
wurden. Sammlungssuche und alphabetische Darstellung behalten ihren sprachabhängigen Vergleich.

Cover werden nur für Serien geladen, die [media-permissions.md](media-permissions.md)
freigibt. Bei allen anderen Serien fragt der Import die Coverquelle nicht an, speichert je
Heft den Status `not_permitted` und meldet eine Warnung für den gesamten Lauf. Der
Verlagsname lautet bei allen Bastei-Serien „Bastei Lübbe“.

Freigegebene Cover werden bei jedem Vollabgleich über strukturierte MediaWiki-Daten geprüft. Die lokal
gespeicherte technische Dateiidentität besteht aus Dateiname, MediaWiki-SHA-1 und
Quellzeitstempel. Stimmt die bekannte SHA-1 mit der Quelle überein, wird die Bilddatei nicht
erneut geladen. Bestehende Cover ohne diese Identität werden beim ersten Lauf nach dem
Deployment einmalig neu geprüft und damit gegebenenfalls korrigiert. Nur ein erfolgreicher
Quellabruf mit `CoverFetchResult::Missing` bestätigt, dass kein kanonisches Cover vorhanden
ist, und entfernt die alte gemeinsame Referenz. Bei jedem Adapterfehler – einschließlich
`NotFound`, MediaWiki-API-, Transport-, Format- und Speicherfehlern – bleibt das zuletzt
funktionierende Cover erhalten. Coverfehler werden mit Quellenkontext gespeichert,
verhindern aber nicht das Schreiben valider bibliografischer Metadaten.

Für Maddrax ist ausschließlich ein auf der aufgelösten Heftseite eingebundenes Bild mit dem
exakten Basisnamen `<dreistellige Heftnummer>tibi` und der Endung JPEG, PNG oder WebP ein
Coverkandidat, beispielsweise `005tibi.jpg`. Hinweisgrafiken wie `Disambig-dark.jpg`,
Skizzen, Rückseiten und Übersetzungsvarianten werden nicht berücksichtigt. Bei keinem oder
mehreren exakten Kandidaten wird kein Cover ausgewählt; die bibliografischen Daten werden
mit einer Coverwarnung weiter importiert. Ein nicht mehr vorhandener Kandidat entfernt eine
alte Referenz, während bei mehreren widersprüchlichen Kandidaten das zuletzt funktionierende
Cover erhalten bleibt.

Bei John Sinclair muss der Dateiname aus `JS` und der vierstelligen Heftnummer bestehen, beispielsweise
`JS 0001.jpg`. Band 1–50 der 2. bis 5. Auflage zeigen das Cover des Gespenster-Krimis, in dem der Roman zuerst
erschien. Dessen Datei heißt nach `GK` und der dreistelligen Nummer, beispielsweise `GK 066.jpg`. Dateien der
zweiten Reihe dieses Namens beginnen mit `GKN` und passen deshalb nicht.

Verkürzte John-Sinclair-Übersichtszeilen bleiben Teil der Quellliste: Fehlende nachfolgende
Spalten für Autoren, Coverzeichner, Teilposition oder Datum werden zunächst als unbekannt
behandelt und aus der Detailseite ergänzt. Nummer und kanonischer Seitenlink sind für die
Entdeckung erforderlich; die vollständigen Pflichtmetadaten werden am Detaildatensatz geprüft.

In der John-Sinclair-Übersicht sind ASCII-Bindestrich (`-`), Gedankenstrich (`–`) und
Geviertstrich (`—`) als Trenner zwischen Nummer und Titel erlaubt. Die angezeigte Nummer
muss weiterhin exakt zur Nummer im kanonischen Linkziel passen. Fehlende kanonische Links,
Nummerabweichungen und mehrdeutige Zeilen bleiben blockierende Listenfehler.

Beide Adapter warten standardmäßig 500 ms zwischen Wiki-Zugriffen. Transiente
Transportfehler sowie HTTP 408, 429 und 5xx werden sowohl bei der vollständigen Quellliste
als auch bei Heftdetails und Coverabrufen höchstens achtmal versucht; erst der letzte fehlgeschlagene
Listenversuch beendet den Lauf und wird als Fehler der Phase `list` gespeichert. Andere
HTTP-4xx-, Parse-, Validierungs- und sonstige nicht transiente Fehler werden nicht
wiederholt. Ausdrückliche temporäre MediaWiki-Fehler im JSON (`maxlag`, `readonly`,
`ratelimited`, `internal_api_error_DBConnectionError`) sind auch bei HTTP 200 wiederholbar.
Zwischen Versuchen steigen die Pausen von einer auf zwei und höchstens vier Sekunden;
die Adapterpausen bleiben zusätzlich bestehen. Unbekannte API-Fehler bleiben dauerhaft;
nach ausgeschöpften Versuchen werden Fehler
weiterhin protokolliert und bestehende Cover erhalten. Die Wiederholung ersetzt keine
erfolgreiche Vollimport-Abnahme. Die Anleitung steht unter
[Lokale Vollimport-Abnahme](mvp-import-acceptance.md).

## Vollständigkeit

| Serie | Publikationslinie | Zählweise | Startheft | Bericht |
|---|---|---|---|---|
| Maddrax | Reguläre Heftserie, Erstauflage | fortlaufend | 1 | [maddrax.md](import-audits/maddrax.md) |
| John Sinclair | Reguläre Heftserie, Erstauflage | fortlaufend | 1 | [john-sinclair.md](import-audits/john-sinclair.md) |

Taschenbücher und andere Reihen gehören nicht zu diesen Linien und werden nicht importiert.

### Weitere Auflagen

Der Adapter für John Sinclair beschreibt zusätzlich vier [weitere Auflagen](adding-import-adapter.md#weitere-auflagen):

| Auflage | Bände | Hefte |
|---|---|---:|
| 2. | 1–749 und Doppelbände 750/751–824/825 | 787 |
| 3. | 1–448 | 448 |
| 4. | 1–218 | 218 |
| 5. | 1–140 | 140 |

Dafür ruft er 57 Romane ab, die in der 1. Auflage fehlen: 50 aus der Reihe „Gespenster-Krimi“ von deren
eigenen Wikiseiten und sieben Ersatzromane aus der Übersicht
[JS-Ersatz-Romane](https://www.gruselroman-wiki.de/index.php?title=JS-Ersatz-Romane), weil das Wiki für sie keine
Seiten hat. Alle übrigen Romane stammen aus der 1. Auflage. Regeln, Quellen und Stichproben stehen unter
[Belege: Auflagen von John Sinclair](john-sinclair-editions.md).

### Berichte

Die Berichte geben den Quellenstand zum angegebenen Zeitpunkt wieder. Jeder Import wiederholt die
Prüfung und speichert ihre Befunde in der Phase `completeness`. Kriterien, Befehl und Zeitpunkte
stehen im [Handbuch für Adapter](adding-import-adapter.md#5-vollständigkeit-nachweisen).

## Betrieb und Recovery

Der Start-Endpunkt persistiert zuerst einen `pending`-Job und antwortet mit HTTP 202. Fortschritt, Abbruchwunsch und Fehler liegen ausschließlich in MariaDB; die Adminseite pollt alle drei Sekunden. Ein Abbruch wird kooperativ vor Abrufen und vor Persistenz erkannt und endet als `cancelled`. Bei einem Backend-Neustart werden verwaiste aktive Jobs als `interrupted` markiert. Ein Retry ist ein neuer, über `retry_of_job_id` verknüpfter Vollscan und ist nur für `failed`, `cancelled` oder `interrupted` erlaubt.

Für die Erstinbetriebnahme:

1. Scheduler deaktiviert lassen.
2. Beide Adapter manuell vollständig synchronisieren.
3. Kontrollieren, dass keine Heft-Provenienz mehr repariert werden muss:
   `SELECT COUNT(*) FROM issues i JOIN series s ON s.id = i.series_id WHERE s.slug IN ('maddrax', 'john-sinclair') AND (i.source_key IS NULL OR i.source_record_id IS NULL);`
   Das Ergebnis muss `0` sein.
4. Die sechs Referenzhefte und Stichproben in der Adminansicht prüfen.
5. Serien aktivieren und einen unveränderten zweiten Lauf kontrollieren.
6. Erst danach den Wochenscheduler aktivieren.

Die Migration kann Maddrax-IDs deterministisch aus der Heftnummer übernehmen. Bei bestehenden
John-Sinclair-Heften lässt sich der vollständige kanonische Wiki-Seitentitel dagegen nicht
verlustfrei aus den alten relationalen Feldern rekonstruieren. Diese Datensätze bleiben deshalb
zunächst vollständig ohne Quellenidentität, statt eine nur teilweise abgesicherte Identität zu
erhalten. Der verpflichtende erste Vollscan ist der kontrollierte Reparaturpfad und schreibt
`source_key` und `source_record_id` gemeinsam aus der autoritativen Übersicht. Eine
Datenbank-Constraint verbietet danach halb gesetzte Quellenidentitäten.

## Referenz-Fixtures

Die Parser-Tests prüfen mindestens:

- Maddrax 1, 409 und 555
- John Sinclair 1, 1000 und 2303

Bei Mappingänderungen müssen die lokalen Fixtures bewusst aktualisiert und sämtliche
Workspace-Tests ausgeführt werden. Live-Wiki-Inhalte sind keine reproduzierbare
Testgrundlage. Die quellenspezifischen Parser und Fixtures liegen im Crate
`importer-adapters`; `importer-core` enthält ausschließlich den generischen Vertrag und die
gemeinsame Vertragsprüfung. Der Ablauf für weitere Quellen ist unter
[Neuen Import-Adapter hinzufügen](adding-import-adapter.md) dokumentiert.

Die Vertragsprüfung ruft jeden Adapter zweimal gegen lokale Fixtures auf, prüft eindeutige
positive Heftnummern, die gepinnten Referenzrecords, Pflichtfelder, Provenienz und
Idempotenz. Ein zusätzlicher MariaDB-Test persistiert alle sechs Referenzhefte und erwartet
beim zweiten Lauf ausschließlich `unchanged`.

## Abbruchnachweis

Ein manueller Abbruch schreibt `cancel_requested_at` und `cancel_requested_by` atomar in den
Importjob. Wiederholte Abbruchanforderungen verändern den zuerst protokollierten Admin nicht.
Wird das Benutzerkonto später gelöscht, bleibt der Zeitpunkt erhalten und der Fremdschlüssel
wird auf `NULL` gesetzt. Der Worker prüft den persistenten Abbruchwunsch vor externen Abrufen
und unmittelbar vor schreibenden Verarbeitungsschritten. MariaDB-Trigger für Insert und
Update ergänzen den Zeitpunkt auch dann, wenn der Akteur außerhalb des regulären
Anwendungspfads gesetzt würde. Eine `CHECK`-Constraint ist hier nicht mit dem für die
Audit-Aufbewahrung notwendigen `ON DELETE SET NULL` kombinierbar.
