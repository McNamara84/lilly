# Abnahme der Sammlungssuche für Issue #57

Dieser Bericht dokumentiert die Umsetzung von
[NFR-PERF-002](https://github.com/McNamara84/lilly/issues/57) und das vereinbarte
Abnahmeverfahren für `GET /api/v1/me/collection`.

## Messvertrag

Der folgende vollständige Messvertrag gilt für das Profil `full`. Pull Requests
verwenden inzwischen die unten beschriebene Kurzprüfung `smoke`; sie ersetzt
keinen vollständigen Abnahmenachweis.

Jedes Szenario muss **p95 < 500 ms** erreichen, sowohl mit einer als auch mit fünf
gleichzeitig laufenden Anfragen. Gemessen wird die vollständige lokale HTTP-Antwort
einschließlich regulärer Cookie-/JWT-Authentifizierung, Kontostatusprüfung, SQL und
JSON-Ausgabe. Nach 20 geprüften Aufwärmanfragen folgen jeweils 200 Messwerte. p95
ist der 190. Wert der sortierten Stichprobe. Ein Wert von genau 500 ms besteht nicht.

Anmeldung, Containerstart, Fixture-Aufbau, SQL-Diagnostik, Browserdarstellung und
Internetlaufzeiten gehören nicht zur gemessenen Antwortzeit. Builds und Browsertests
laufen vor beziehungsweise nach der HTTP-Messung. Jeder Worker verwendet eine
eigene Verbindung und hält höchstens eine Anfrage offen. Das Verfahren prüft die
festgelegte Parallelität, keine unbegrenzte Ankunftsrate.

Jede Antwort wird gegen ein unabhängig in Python berechnetes Ergebnis geprüft:
Trefferzahl, Reihenfolge, Pagination, Heft- und Exemplardaten, Notizen und Zeitstempel.
HTTP-/JSON-Fehler, falsche Ergebnisse, fehlende Messwerte, ein überlasteter
Lastgenerator und Überschreitungen führen zum Fehlerstatus. Es gibt keine
automatischen Wiederholungen oder verworfenen langsamen Antworten.

## Referenzdaten und Szenarien

Die deterministische Fixture-Version 5 enthält 8.593 aktive Kataloghefte in zwei
Serien sowie eine zusätzliche inaktive Serie. 7.000 Hefte gehören zu den Hauptauflagen.
Die übrigen 1.593 bilden vier weitere Auflagen der zweiten Serie mit denselben Nummern
wie bei [John Sinclair](john-sinclair-editions.md), einschließlich der 38 Doppelbände. Alle
Einträge haben eine bekannte Auflage; Zweitexemplare liegen in der 2. Auflage, wenn der Roman
dort erschienen ist. Bis Version 4 gab es nur Hauptauflagen, bis Version 3 eine freie
Editionsbezeichnung. Die eigenen Exemplare
ergeben genau **10.000 eigene Einträge**. Die Daten
variieren Besitzstatus, Zustandsnoten einschließlich zulässiger fehlender Noten,
Titel, Autoren, Mitautoren, Coverzeichner, Umlaute, Akzente, Erfassungsdatum
und Notizlänge.

Der erste Durchlauf verwendet nur diese Sammlung. Danach werden **100.000 fremde
Einträge** von 100 Konten mit unterschiedlichen Besitzstatus und Zustandsnoten
ergänzt. Beide Phasen verwenden dieselben 65 Szenarien und dieselbe Ergebnisreferenz.
Das ergibt **260 Messreihen mit 52.000 gemessenen Antworten** und zusätzlich 5.200
Aufwärmanfragen. SQL-Diagnostik und Browserprüfungen zählen nicht zu diesen Werten.

| Gruppe | Geprüfte Varianten |
| --- | --- |
| Grundansicht | Standardseite, volle Seite mit 100 Treffern, beide Serien separat |
| Besitz und Zustand | `owned`, `duplicate`, `wanted`, Z0 bis Z4, Zustandsbereich |
| Heftauswahl | Heftnummer und konkrete Heft-ID |
| Teilstringsuche | Häufige, seltene und fehlende Titel-/Autorenbegriffe, Akzente und Umlaute, allgemeines `q` |
| Sortierung | Heftnummer, Serie, Zustand, Titel, Autor und Erfassungsdatum jeweils auf- und absteigend |
| Kombinationen | Serie/Status/Zustand, Serie/Titel, Serie/Autor, Autor/Zustand, Suche mit Autorensortierung |
| Pagination | Seiten 2, 100, 200 und 201, letzte Autorenseite, Seitengrößenbegrenzung, Normalisierung von 0, Offset-Begrenzung |
| Fehlende Hefte | Beide Serien, Titel-/Autorensuche sowie alle zulässigen Sortierungen in beiden Richtungen |
| Auflagen | Eigene Exemplare der 2. Auflage und fehlende Hefte der 2. Auflage |

Die vollständigen Parameter stehen in `scripts/collection_fixture.py`. Fachliche
Negativfälle und ungültige Sortierungen werden von den bestehenden Backend-Tests
geprüft und nicht als schnelle Treffer in die Performance-Statistik aufgenommen.

## Technische Änderungen

Die Trefferabfrage sortiert zunächst nur Eintrags-IDs und den benötigten Sortierwert.
Erst nach `LIMIT`/`OFFSET` werden die vollständigen Daten der Ergebnisseite geladen.
Dadurch müssen lange Notizen und andere breite Felder nicht für sämtliche
Kandidaten materialisiert werden.

Die äußere Abfrage verwendet `STRAIGHT_JOIN`, damit MariaDB die bereits begrenzte
Ergebnisseite vor den vollständigen Sammlungs-, Heft- und Seriendaten liest. Bei
tiefen Offsets konnte der Optimierer diese Reihenfolge zuvor umkehren und trotz
der Seitenauswahl nochmals alle 10.000 vollständigen Sammlungseinträge lesen.
Der Performance-Runner prüft deshalb in beiden Datenphasen zusätzlich, dass die
äußeren Sammlungszugriffe höchstens der normalisierten Seitengröße entsprechen.
Die Kandidatensuche innerhalb der materialisierten Seite und die gesonderte
Abfrage der fehlenden Hefte bleiben davon ausgenommen.

Die Zählung aller Exemplare, die Autorenränge und die Prüfung auf fehlende Hefte
schreiben den Index `idx_collection_user_issue_copy` mit `FORCE INDEX` vor. Ohne
diese Vorgabe hängt es von den zufällig gezogenen Stichproben der Tabellenstatistik
ab, ob MariaDB nur die Einträge des Nutzers oder die Einträge aller Nutzer liest.
In den Referenzdaten sind das 20.000 oder über 100.000 Zeilen je Teilabfrage.

Für die Autorensortierung erhält jede Person, die an einem eigenen Heft als Autor
beteiligt ist, einmal je Abfrage einen numerischen Rang unter der vereinbarten
Kollation. Nur diese Personen und der leere Sentinel gehen in die Rangberechnung
ein. Personen ohne Bezug zur eigenen Sammlung vergrößern das Sortierfenster daher
nicht. Jedes Heft erhält anschließend den kleinsten Rang seiner Autoren. Dadurch
werden nur wenige Namen miteinander verglichen; die Gruppierung über Tausende
Hefte arbeitet ausschließlich mit Zahlen. Die Messwerte dieser Fassung stehen im
Abschnitt [Mehr Abstand bei der Autorensortierung](#mehr-abstand-bei-der-autorensortierung-vom-25-dezember-2026).
`DENSE_RANK` mit `utf8mb4_unicode_ci` erhält die Gleichbehandlung von Groß-/Klein-
schreibung und Akzenten. Ein leerer Sentinel erhält die bisherige Sortierung von
fehlenden beziehungsweise leeren Autorennamen. Der neue Index
`idx_issue_persons_role_issue_person` unterstützt den Zugriff auf Autorenbeziehungen.
Filterwerte bleiben gebundene Parameter; die bisherigen stabilen Gleichstandsregeln
und die Nutzerabgrenzung bleiben erhalten.

Auch die Seriennamen erhalten für die Kandidatensortierung einmal je Abfrage einen
numerischen Rang unter der vorhandenen Spaltenkollation. So vergleicht insbesondere
die tiefe Seitennavigation kurze Zahlen statt wiederholt breite Seriennamen. Die
vollständigen Namen werden erst für die Ergebnisseite geladen. Zulässige Namen mit
Groß-/Kleinschreibung und Akzenten sowie stabile Reihenfolgen mehrerer Exemplare
werden zusätzlich über mehrere Seiten und Sortierrichtungen geprüft.

Für jede Variante werden die tatsächlich ausgeführten Zähl- und Trefferabfragen
über das Datenbankprotokoll erfasst. `EXPLAIN FORMAT=JSON` und
`ANALYZE FORMAT=JSON` laufen anschließend außerhalb der Zeitmessung. Vor der
Erfassung wird der Backend-Verbindungspool bei bereits aktivierter Protokollierung
neu gestartet: MariaDB kann bei zuvor ohne Protokollierung vorbereiteten Abfragen
sonst die Platzhalter statt der eingesetzten Parameter ausgeben. Der dynamische
Loopback-Port wird danach erneut ermittelt. Die Protokollierung ist während aller
Zeitmessungen ausgeschaltet. Der Runner prüft in jeder konfigurierten Datenphase
die vollständige Matrix aus Szenario und Abfrageart sowie die Struktur der
ausgeführten Pläne und gültige Zeilenmetriken. Nach Ergänzen fremder Daten prüft
er zusätzlich den Nutzerindexzugriff und die tatsächlich
besuchten Sammlungszeilen einschließlich wiederholter Join-Durchläufe. Die Grenze
beträgt je Sammlungsalias 10.000 Zeilen mit 5 % Rundungsmarge plus 100 Zeilen für
Seitenzugriffe. Begrenzte Primärschlüsselzugriffe auf die bereits ausgewählte Seite
sind zulässig. Nullmal ausgeführte Teilpläne werden nicht als Scan gewertet.

Im Frontend liest eine bestätigte Online-Sitzung bei unveränderter Sammlung nur
die Warteschlangenzähler und die Einträge der aktuellen Ergebnisseite. Eine
gemeinsame IndexedDB-Schreibtransaktion über Sammlung, Änderungen und Konflikte
verbindet diese Prüfung mit dem Cache-Abgleich. Andere Tabs können Konflikte damit
nicht zwischen getrennten Prüfungen in die Warteschlange verschieben. Erkennt
die Transaktion lokale Änderungen oder behält sie einen ausstehenden Eintrag,
werden die lokalen Ergebnisse angezeigt. Ohne ausstehende Änderungen entfällt
das Lesen der gesamten Sammlung. Eine laufende Snapshot-Aktualisierung desselben
Tabs wird für den Seitenabgleich vollständig zurückgerollt und nach einer Sekunde
erneut versucht. So blockiert ihr langer Cache-Schreibvorgang insbesondere in
WebKit keine neue Suche. Der vorherige Snapshot und lokale Änderungen bleiben
erhalten; ein Sitzungswechsel verhindert die Wiederholung mit alten Daten.
Sitzungswechsel und abgebrochene Anfragen werden nach asynchronen Schritten
erneut geprüft, auch bei WebKit, das abgebrochene Anfragen als `TypeError` melden
kann.

## Lokale Referenzumgebung

Der historische lokale Abnahmelauf `4bb9a57d0d964d659b65be7d52827495` baut die geänderten Quellen auf
Basis von `0c539bf0fce8b3961b47b4c10b73bb72d62d78a4`. Das Protokoll kennzeichnet
den Arbeitsstand ausdrücklich als geändert; der abschließende Commit entsteht nach
den Prüfungen. Änderungen an Bericht und Tests nach dem Build verändern das
gemessene Release-Binary nicht.

| Bestandteil | Tatsächlich geprüftes Profil |
| --- | --- |
| Host | Windows 11, AMD Ryzen 7 3800X, Docker Desktop mit WSL2-Kernel 6.6.87.2 |
| Docker-VM | 16 logische CPUs, 16.727.080.960 Byte RAM |
| Backend | Rust 1.100.0, Release-Build, 1 CPU, 512 MiB RAM |
| Datenbank | MariaDB 13.0.2, 1 CPU, 1 GiB RAM, 256 MiB InnoDB-Buffer-Pool |
| Lastgenerator | Python 3.14.0 auf dem Host |
| Docker Client/Server | 29.9.3 / 29.9.3 |
| Fixture | Version 2, Seed 0, Manifest-SHA-256 `957f9eb724a96d637f9d00fdd15a84b802785066e8947a09d8ee49c708354fae` |

Containerlimits werden über Docker-Inspect und den tatsächlichen Datenbankwert
geprüft. Gleiche Limits garantieren keine identische CPU-Leistung auf anderen
Hosts. Der dokumentierte lokale Lauf ersetzt deshalb den späteren CI-Lauf nicht.

Der reguläre Ratenbegrenzer läuft mit dem ausschließlich im Messprofil erhöhten
Budget von 1.000.000 authentifizierten API-Anfragen pro Minute. Anmeldung und
Sitzungskontrolle bleiben regulär; Demo-Seeding, E2E-Adapter und Import-Scheduler
sind deaktiviert.

Der ursprüngliche Code verfehlte die Grenze bereits ohne fremde Einträge bei
aufsteigender Autorensortierung mit fünf parallelen Anfragen: **p95 790,048 ms**.
Dieser Ausgangslauf wurde am ersten Fehler beendet; er ist kein vollständiger
Baseline-Nachweis. Die eigene Sammlung und das Ressourcenprofil entsprachen der
Abnahme; die spätere Fixture-Version 2 variiert zusätzlich die Statusdaten fremder
Sammlungen. Der ursprünglich pro Exemplar ausgeführte Autoren-Unterselect wurde
dabei rund 10.000-mal ausgewertet.

Eine Zwischenversion verfehlte die Grenze bei der letzten Autorenseite mit fünf
parallelen Anfragen (**p95 602,476 ms**). Das führte zur zusätzlichen Optimierung
der Seriennamen in den Sortierschlüsseln. Dieser fehlgeschlagene Lauf bleibt als
Diagnose erhalten und wird nicht mit dem abschließenden Abnahmelauf vermischt.

## Messergebnis der ursprünglichen lokalen Vollabnahme

Der lokale Lauf `4bb9a57d0d964d659b65be7d52827495` ist **bestanden**. Alle 252 Messreihen
enthalten genau 200 gültige Antworten ohne Fehler. Jede Reihe erfüllt separat
**p95 < 500 ms**. Die folgende Tabelle zeigt jeweils den langsamsten Szenario-p95
der betreffenden Gruppe; es handelt sich nicht um ein Gesamtperzentil.

| Datenbestand | Parallelität | Messreihen | Langsamstes Szenario | Höchster p95 |
| --- | ---: | ---: | --- | ---: |
| 10.000 eigene Einträge | 1 | 63 | Breite Suche mit Autorensortierung | 70,914 ms |
| 10.000 eigene Einträge | 5 | 63 | Breite Suche mit Autorensortierung | 387,921 ms |
| Zusätzlich 100.000 fremde Einträge | 1 | 63 | Letzte Seite mit Autorensortierung | 71,030 ms |
| Zusätzlich 100.000 fremde Einträge | 5 | 63 | Besitzstatus `owned` | 410,528 ms |

Die reguläre aufsteigende Autorensortierung erreicht mit fünf parallelen Anfragen
304,112 ms ohne und 377,160 ms mit fremden Einträgen. Die letzte Autorenseite erreicht
303,072 beziehungsweise 383,882 ms. Ihre Trefferabfrage benötigt im ausgeführten
SQL-Plan rund 19,9 beziehungsweise 26,2 ms. Die reguläre Autorentrefferabfrage liegt
bei rund 19,8 beziehungsweise 19,4 ms gegenüber rund 62,4 ms im Ausgangscode.

Nach Ergänzen fremder Daten besuchen die ausgeführten Pläne höchstens rund 10.100
Zeilen je `ce`-Alias einschließlich Seitenzugriffen; die Autorenquelle
`ce_authors` besucht höchstens 10.000 eigene Zeilen. Alle 126 Zähl-/Trefferpläne
dieser Phase bestehen die Prüfung der Nutzerindizes und Zeilengrenzen. Der höchste
CPU-Anteil des Lastgenerators liegt bei rund 0,211 eines Kerns, unter seiner
Überlastungsgrenze von 0,9 für fünf Worker.

Die anschließende Prüfung verzögerter Suchantworten besteht in **Chromium, Firefox
und WebKit mit 10.000 eigenen Einträgen**. Container und Volumes des Laufs wurden
erfolgreich entfernt. Rohwerte, sämtliche SQL-Pläne und die vollständige Tabelle
stehen lokal in `performance-results/collection/results.json` beziehungsweise
`performance-results/collection/summary.md`.

## Prüfungen und Testabdeckung der ursprünglichen Vollabnahme

| Prüfung | Ergebnis |
| --- | --- |
| Rust-Workspace mit echter MariaDB | 439 Tests erfolgreich; lokal unter Windows und in der Linux-Coverage-Umgebung |
| Rust-Coverage unter Linux | 87,99 % Zeilen im Workspace; alle 37 ausführbaren Regionen des geänderten Abfragekörpers und alle 9 Regionen der Sortierfeldfunktion abgedeckt |
| Frontend mit Vitest | 1.040 Tests erfolgreich; 98,79 % Statements, 90,60 % Branches, 99,48 % Zeilen |
| Python-Suite | 79 Tests, davon 25 plattformbedingt übersprungen; 40 Tests für Fixture, Ergebnisreferenz und Messwerkzeug |
| Python-Coverage der neuen Module | Jeweils 100 % Statements und Branches für Fixture und Performance-Runner |
| Sammlung und PWA in Chromium, Firefox und WebKit | 122 Tests erfolgreich, 1 vorhandener plattformabhängiger Skip, keine Wiederholungen |
| Verzögerte Suche mit 10.000 eigenen Einträgen | Je ein erfolgreicher zusätzlicher Test in Chromium, Firefox und WebKit, keine Wiederholungen |
| Statische Prüfungen | Rustfmt, Clippy mit Warnungen als Fehler, OpenAPI-Abgleich, Prettier, ESLint und Svelte-/TypeScript-Prüfung erfolgreich |

Die neue Datenbankprüfung deckt unter anderem mehrere Exemplare und Autoren,
fehlende und leere Autorennamen, kollationsgleiche Namen, stabile Gleichstände,
lange private Notizen, fremde Konten, inaktive Serien, Filterkombinationen und
späte Seiten ab. Die Frontend-Tests halten alte Antworten gezielt zurück und prüfen
Erfolg, Fehler und Abbruch überholter Anfragen sowie Ladezustand und Unmount.
Zusätzlich werden Debounce, verzögerte Cache-Aktualisierung, lokale Änderungen,
Konflikte, Logout und Sitzungswechsel geprüft. Die vorhandenen Tests für
Offlinebetrieb und mehrere Browser-Tabs bleiben erfolgreich.

Ein vorhandener Importtest verwendet jetzt das plattformgerechte temporäre
Verzeichnis, damit er auch unter Windows seinen Cover-Download prüfen kann.

## Korrekturen aus der ersten Review-Runde

Die drei Review-Befunde sind durch Regressionstests abgesichert:

- Zwei getrennte IndexedDB-Verbindungen verschieben einen Konflikt zurück in die
  Warteschlange beziehungsweise speichern eine Änderung unmittelbar vor dem
  Seitenabgleich. In beiden Fällen erscheinen die lokalen Änderungen. Weitere
  Fälle prüfen leere Ergebnisseiten, andere Konten, Transaktionsabbruch und
  Sitzungswechsel vor und beim Commit. Die Snapshot-Unterbrechung wird mit
  Änderungen vor und während der Pause sowie Logout und erneuter Anmeldung
  geprüft; echte Speicherfehler bleiben Fehler.
- Eine echte MariaDB-Abfrage mit 10.000 zusätzlichen, unbeteiligten Personen
  verarbeitet für ein Konto mit einem gesammelten Heft im Autorenfenster genau
  zwei Zeilen: das eigene Heft und den Sentinel. Die bestehenden Prüfungen für
  leere Namen und kollationsgleiche Gleichstände bleiben erhalten. Nur Hefte mit
  Autorenbeziehungen benötigen einen Namen in der Rangquelle; fehlende Autoren
  erhalten über den Seiten-Join denselben Rang wie der leere Sentinel.
  Autorenabfragen beginnen bei der eigenen Sammlung.
- Leere, unvollständige, doppelte oder strukturell ungültige Planlisten werden
  auch für `own-only` abgelehnt. Ungültige Ausführungsmetriken scheitern in beiden
  Phasen; Nutzerindex und Scan-Grenze werden weiterhin nur für `with-foreign`
  erzwungen. Der historische vollständige Messbericht besteht auch die neue
  Strukturprüfung.

Die 439 Rust-Tests mit echter MariaDB und alle 1.056 Frontend-Tests bestehen.
Die Frontend-Abdeckung beträgt 98,82 % Statements und 90,63 % Branches. Alle neu
hinzugekommenen ausführbaren Zeilen im IndexedDB-Modul sind abgedeckt. Die
Python-Suite umfasst jetzt 88 Tests mit 25 plattformbedingten Skips; die 49 Tests
für Fixture und Performance-Runner decken beide Module weiterhin zu 100 % bei
Statements und Branches ab. Rustfmt, Clippy, Prettier, ESLint und die
Svelte-/TypeScript-Prüfung sind erfolgreich.

Auch die erneuten Sammlung- und PWA-Prüfungen in Chromium, Firefox und WebKit
bestehen: 122 erfolgreiche Tests, ein vorhandener plattformabhängiger Skip und
keine Wiederholungen. Die verzögerte Suche mit 10.000 eigenen Einträgen besteht
zusätzlich in allen drei Browsern.

Der gemeinsame Abschlusslauf `fba0a4f0deec43cfa590f3265e43a96f` mit `--profile
smoke --browser-check` ist bestanden: zwölf Messreihen mit je 200 gültigen
Antworten sowie die große Sammlung in allen drei Browsern. Höchster p95:
**492,923 ms** bei der kombinierten Suche mit Autorensortierung. Aufsteigende
Autorensortierung: **394,648 ms**, absteigende: **392,443 ms**, letzte Autorenseite:
**405,895 ms**. Einschließlich Browser-Build, Browserprüfung und Aufräumen dauerte
der Lauf **232,170 Sekunden (3 Minuten 52 Sekunden)**; der Backend-Build war im
Docker-Cache. Die Rohdaten liegen in
`performance-results/collection-review-accepted/`. Dieser Kurzlauf ersetzt
keine vollständige Abnahme aller 252 Messreihen.

Beim Nachtesten wurde außerdem das Aufräumen des optionalen Browserprofils
korrigiert: Der Runner entfernt nun auch dessen Container und Volumes.

## Korrektur aus der zweiten Review-Runde

Der lokale Comparator verwendete für `sort=author` bisher den Serien-Fallback.
Außerdem kehrte `desc` auch die Gleichstandsregeln um. Das betraf Online-Antworten,
sobald eine ausstehende lokale Änderung oder ein Konflikt die Anzeige aus dem
Cache erforderte.

Die lokale Autorensortierung bestimmt jetzt einmal je gefiltertem logischen Heft
den kleinsten Autorennamen. Groß-/Kleinschreibung, Akzente und nachgestellte
ASCII-Leerzeichen werden bei den Textvergleichen gleichbehandelt; fehlende und
leere Autoren verwenden den leeren Sortierschlüssel. Nur der gewählte
Primärschlüssel wechselt die Richtung. Serie, Heftnummer und Eintrags-ID bleiben
als sekundäre Schlüssel aufsteigend. Virtuelle fehlende Einträge verwenden
abschließend die Heft-ID. Standardreihenfolge, fehlende Zustandsnoten gemäß
SQL-`FIELD` und zeitlich gleiche Datumswerte sind ebenfalls angeglichen.

20 neue Unit- und Integrationstests prüfen beide Richtungen aller Sortierungen,
unsortierte Mitautorenlisten, kollationsgleiche Namen, leere Autoren, mehrere
Exemplare und Gleichstände über Seitengrenzen. Der echte API-Client wird mit
ausstehenden Änderungen und Konflikten über fünf Seiten geprüft. Die vollständige
Frontend-Suite besteht mit 1.076 Tests; das lokale Sortiermodul erreicht 100 %
Zeilen- und Funktionsabdeckung sowie 98,02 % Branches. Die gesamte
Frontend-Abdeckung beträgt 98,82 % Statements und 90,67 % Branches.

Die Browser-Sortierprüfung initialisiert den Cache aus dem echten API-Snapshot
und ändert ausschließlich eine lokale Notiz. Dadurch bleiben die Sortierschlüssel
unverändert und die sichtbaren Eintrags-IDs lassen sich direkt mit der API
vergleichen. Beide Richtungen und die ersten zwei Seiten werden jeweils mit
ausstehender Änderung und Konflikt geprüft. Zusätzlich laufen die vorhandenen
Sammlungs- und PWA-Prüfungen mit regulärem Cache-Aufbau.

Die zusätzliche lokale Prüfung mit 10.000 eigenen und 100.000 fremden Einträgen
besteht in Chromium, Firefox und WebKit: sechs Browserprüfungen für die
Autorenreihenfolge mit beiden lokalen Zuständen und für verzögerte Suchantworten,
ohne Wiederholungen. Der große Testcache wird aus dem echten Snapshot vorbereitet;
seine Initialisierung gehört nicht zur gemessenen API-Latenz. Die Rohdaten stehen
in `performance-results/ordering-large-accepted-browser.json` und
`performance-results/ordering-large-accepted-playwright.json`.

Ein vorhandener Exemplartest wartet nun auf die benötigten Katalogreferenzen im
Cache, bevor er ein weiteres Exemplar anlegt. Seine Erfolgsbedingungen für
Speichern, Anzeigen, Ändern und Löschen bleiben unverändert.
Die abschließende Sammlung-/PWA-Suite in Chromium, Firefox und WebKit besteht mit
125 erfolgreichen Tests, einem vorhandenen Plattform-Skip und ohne Wiederholungen.

## Reproduktion und CI

Für die reine API-Prüfung reichen Docker Compose und Python ab 3.12:

```bash
python scripts/collection_performance.py
```

Die kurze PR-Prüfung verwendet denselben vollständigen Datenbestand mit 10.000
eigenen und 100.000 fremden Einträgen, ausschließlich fünf Worker und weiterhin
20 Aufwärmanfragen sowie 200 Messwerte je Szenario. Sie misst genau 2.600 Antworten
in 13 fest definierten Szenarien:

```bash
python scripts/collection_performance.py --profile smoke
```

Enthalten sind Grundansicht, volle Seite, Besitzstatus `owned`, Zustandsbereich,
Autorenfilter, breite allgemeine Suche, Titel- und Autorensortierung in beiden Richtungen, breite
Suche mit Autorensortierung, letzte Autorenseite und Autorensortierung fehlender
Hefte. Die Namen und Parameter werden aus derselben vollständigen Fixture gewählt.
Ergebnisreferenz, Nutzerindexprüfung, Ressourcenlimits und **p95 < 500 ms** bleiben
verbindlich. Die Berichte nennen das Profil ausdrücklich; eine Kurzprüfung kann
nicht als vollständige Matrix oder Skalierungsvergleich bestehen.

Der erste vollständige CI-Lauf
[44980059617](https://github.com/McNamara84/lilly/actions/runs/44980059617/job/137078567787)
verfehlte bei aufsteigender Autorensortierung mit fünf Workern und fremden Einträgen
die Grenze: **p95 506,830 ms**. Er belegt keine erfolgreiche CI-Abnahme. Für mehr
Abstand zur Grenze fasst die ungefilterte Zählabfrage eigene Exemplare jetzt zuerst
über einen abgedeckten Nutzerindex je Heft zusammen und prüft anschließend die
aktiven Serien. Zusätzliche Filter verwenden weiterhin die bisherige Abfrage.
Die Korrektur wird auch in der Kurzprüfung durch die betroffenen Autorenfälle
kontrolliert.

Die neue Profilaufteilung wurde zusätzlich lokal geprüft: 439 Rust-Tests sowie
85 Python-Tests mit 25 plattformbedingten Skips bestehen. Die 46 Tests für Fixture
und Messwerkzeug erreichen 100 % Statements und Branches in beiden Python-Modulen.
Sie prüfen die vollständige und die kurze Matrix, die unveränderten Stichproben
und Grenzwerte, fehlende/zusätzliche Messreihen, den Verbleib des langsamen
Autorenfalls sowie einen tatsächlichen Fehlerstatus bei genau 500 ms.

Der neue lokale Kurzlauf `211a613305a04b33900e732132211b7a` besteht mit genau zwölf
Messreihen und 2.400 Antworten. Einschließlich Aufbau und Aufräumen benötigt er
**167,413 Sekunden (2 Minuten 47 Sekunden)**. Höchster p95: **397,485 ms** beim
Besitzstatus `owned`; aufsteigende Autorensortierung: **295,849 ms**, letzte
Autorenseite: **302,515 ms**. Der Release-Build war bereits im lokalen Docker-Cache.
Die Rohwerte liegen in `performance-results/collection-smoke/`. Diese Kurzprüfung
ist ein eigener Nachweis für die ausgewählten Fälle und keine Wiederholung der
vollständigen Abnahme. Die Laufzeit im GitHub-Runner wird separat geprüft.

Für die ergänzende Prüfung der großen Sammlung in drei Browsern:

```bash
cd frontend
npm ci
npx playwright install --with-deps chromium firefox webkit
cd ..
python scripts/collection_performance.py --browser-check
```

Der Runner erzeugt ein eigenes Compose-Projekt mit zufälligen Zugangsdaten,
Loopback-Port und privaten Volumes. Er akzeptiert keine beliebige Ziel-Datenbank und
prüft vor dem Einspielen, dass seine Datenbank leer ist. Anschließend entfernt er
seine Container und Volumes, auch nach einem Fehler. JSON und Markdown unter
`performance-results/collection/` enthalten Lauf-ID, Basis-Commit, Änderungsstatus,
Fixture-Prüfsumme, Versionen, tatsächliche Ressourcenlimits, SQL-Pläne und sämtliche
Latenzwerte. Unvollständige Läufe behalten den Fehlerstatus.

Der wiederverwendbare Workflow `.github/workflows/collection-performance.yml` führt
bei Pull Requests `smoke` und auf `main` verpflichtend `full` aus. Die vollständige
Variante umfasst auch die große Sammlung in drei Browsern. Die Kurzprüfung benötigt
in diesem Job weder Node noch Browser-Downloads; die regulären E2E-Jobs bleiben
erhalten. Beide Varianten verwenden ein aus dem geprüften Commit gebautes
Release-Image und bewahren Ergebnisartefakte für 14 Tage auf. Manuelle Starts
verwenden standardmäßig `full` und bieten beide Profile zur Auswahl an. Auf `main`
hängt die Veröffentlichung der Release-Images vom erfolgreichen vollständigen
Performance-Job ab; dadurch hängt auch das anschließende Deployment davon ab.
`--skip-build` ist für einen sauberen CI-Checkout mit passendem OCI-Revision-Label
reserviert. Verfehlt ein Szenario die Grenze, entscheidet ein Vergleich mit der
veröffentlichten Version, ob der Lauf auf einem anderen Runner wiederholt wird; siehe
[Vergleich auf derselben Maschine](#vergleich-mit-der-veröffentlichten-version-vom-26-dezember-2026).

Der stabile Prüfjob heißt `Collection Performance / Collection search p95`. Eine
zusätzliche Merge-Sperre über Required Checks muss in den GitHub-Branchregeln
konfiguriert sein. Die obigen ursprünglichen Vollmesswerte dokumentieren den lokalen
Referenzlauf; der fehlgeschlagene erste CI-Lauf und spätere Kurzprüfungen sind
getrennt davon zu bewerten.

## Korrektur der CI-Regression vom 22. November 2026

Der Lauf [44996200248](https://github.com/McNamara84/lilly/actions/runs/44996200248)
bestand die letzte Autorenseite mit fünf parallelen Anfragen bei **400,300 ms**.
Der folgende Lauf
[45001688401](https://github.com/McNamara84/lilly/actions/runs/45001688401/job/137144407848)
scheiterte dort bei **692,184 ms**, obwohl der einzige neue Commit lediglich
`.gitignore` änderte. Die Berichte nennen unterschiedliche Runner-Prozessoren:
Intel Xeon 6975P-C beziehungsweise AMD EPYC 7763. Die Containerlimits und das
Datenbank-Image waren identisch. Gleiche CPU-Quoten stellen somit keine gleiche
Rechenleistung sicher.

Beide CI-Pläne zeigen außerdem die ungünstige äußere Join-Reihenfolge der letzten
Autorenseite: Zuerst wurden 7.001 Kataloghefte und rund 10.000 vollständige
Sammlungseinträge besucht, erst anschließend die 50 ausgewählten Eintrags-IDs.
Die schnellere Umgebung verdeckte diesen zusätzlichen Aufwand im ersten Lauf.
Die oben beschriebene äußere `STRAIGHT_JOIN`-Korrektur hält die Seitenauswahl vorn.
Die zusätzliche Planprüfung lehnt beide alten CI-Pläne unabhängig von der
gemessenen Laufzeit ab. Regressionstests decken beide Datenphasen, normalisierte
Seitengrößen und den getrennten Abfragepfad für fehlende Hefte ab. Die Stichproben,
Parallelitäten und die strikte Grenze von 500 ms bleiben unverändert.

Der lokale HTTP-Volltest `39586e060ee14fc3a7ec9d340aad4582` auf einem AMD Ryzen 7
3800X besteht mit **252 Messreihen und 50.400 geprüften Antworten**. Er verwendet
eine isolierte Kopie von `518dbfd2babcedfbbd96b80ebad2d93be8386071` mit der
SQL-Korrektur; das Protokoll kennzeichnet den Quellstand als geändert. Andere
unfertige Arbeitskopie-Änderungen sind nicht enthalten. Die bestehenden CPU-,
Speicher- und Datenlimits gelten unverändert.

| Datenbestand | Parallelität | Messreihen | Höchster p95 |
| --- | ---: | ---: | ---: |
| 10.000 eigene Einträge | 1 | 63 | 101,191 ms |
| 10.000 eigene Einträge | 5 | 63 | 493,887 ms |
| Zusätzlich 100.000 fremde Einträge | 1 | 63 | 78,510 ms |
| Zusätzlich 100.000 fremde Einträge | 5 | 63 | 490,902 ms |

Die letzte Autorenseite erreicht mit fünf Workern **484,391 ms** ohne und
**406,467 ms** mit fremden Einträgen. Alle ausgeführten SQL-Pläne erfüllen auch
die zusätzliche Begrenzung der äußeren Seitenzugriffe. Rohwerte und Pläne liegen
unter `.tmp/ci-performance-20261122/fixed-full/`. Dies ist ein lokaler HTTP-Nachweis;
der nächste CI-Lauf einschließlich Browserprüfung erfolgt nach Commit und Push.

## Mehr Abstand bei der Autorensortierung vom 25. Dezember 2026

Die breite Suche mit Autorensortierung (`search-sort-author`) lag mit fünf Workern
zuletzt nur knapp unter der Grenze: p95 zwischen 490 und 497 ms auf dem lokalen
Referenzrechner. Weil der vollständige Lauf auf `main` vor dem Deployment verpflichtend
ist, konnte schon eine etwas langsamere Umgebung eine Auslieferung blockieren.

### Ursache im Abfrageplan

Jede Anfrage führt eine Zähl- und eine Trefferabfrage aus. Im ausgeführten Plan der
Trefferabfrage entfiel rund die Hälfte der Zeit auf die Ermittlung der Autorenränge
(in ungestörten Läufen 21 bis 24 von 40 bis 47 ms): Für jedes der 5.000 eigenen Hefte wurde zuerst der
kleinste Autorenname als Text gruppiert und zwischengespeichert. Anschließend
sortierte `DENSE_RANK` diese 5.001 Namen einschließlich Sentinel, obwohl darin nur
vier verschiedene Personen vorkommen.

Die Datenbank darf nur eine CPU verwenden. Bei fünf gleichzeitigen Anfragen summiert
sich deshalb die Rechenzeit aller Anfragen, und Docker teilt sie in Abschnitten von
100 ms zu. Die Messwerte häufen sich daher in Stufen von rund 100 ms; eine moderate
Einsparung je Anfrage kann eine ganze Stufe ausmachen.

### Änderung

Der Rang wird jetzt je Person statt je Heft vergeben. Die Rangberechnung sortiert im
Referenzbestand 5 statt 5.001 Namen, und jedes Heft übernimmt den kleinsten Rang seiner
Autoren. Der Teilplan benötigt noch 13 bis 15 ms, die gesamte Trefferabfrage 29 bis
35 ms. Die Zahl der gelesenen eigenen Sammlungszeilen bleibt gleich (10.050 für `ce`,
10.000 für `ce_authors`). Zählabfrage, Indizes, API-Vertrag, Stichproben und Grenzwerte
sind unverändert. `.sqlx` ist nicht betroffen, weil die Abfrage zur Laufzeit entsteht.

144 Abfragepaare aus drei Konten, acht Filtern, drei Seiten und beiden Richtungen
liefern mit alter und neuer Fassung identische Zeilen. Der bestehende Datenbanktest
prüft zusätzlich, dass ein zweites Heft derselben Person die Rangberechnung nicht
vergrößert.

Folgende Varianten wurden gemessen und verworfen:

| Variante | Grund |
| --- | --- |
| Feste Join-Reihenfolge ab den Autoren | Gleich schnell bei 10.000 Einträgen, aber 3,0 statt 0,4 ms bei einem einzelnen Eintrag |
| Zählabfrage je Heft statt je Exemplar | Rund 3 ms schneller bei der breiten Suche, aber 36 statt 5 ms beim Autorenfilter |
| Filter je Heft und Exemplare erst für die Seite laden | Höchstens rund 4 ms weniger CPU-Zeit bei deutlich aufwendigerem SQL; die einfachere Form ist auf der letzten Seite langsamer als die gewählte Fassung |

Bei Sammlungen mit 1.000 Einträgen benötigt die neue Trefferabfrage rund 0,7 ms mehr
als bisher (6,5 statt 5,8 ms), weil sie alle Hefte der beteiligten Autoren gruppiert.
Bei einem einzelnen Eintrag besteht kein messbarer Unterschied.

### Messergebnisse

Verglichen wurden `f1a4e80` (alt) und derselbe Stand mit der Änderung (neu), jeweils
mit MariaDB 13.1.2 und Rust 1.100.1 auf dem AMD Ryzen 7 3800X. Auf dem Rechner lief
währenddessen eine andere Entwicklungsumgebung mit; die mittlere Gesamtauslastung lag
je Lauf zwischen 34 und 63 %.

Im direkten Vergleich bearbeiteten beide Backends abwechselnd kurze Blöcke gegen
dieselbe Datenbank. Schwankungen des Rechners treffen so beide Fassungen:

| Szenario, fünf Worker | p95 alt | p95 neu | Datenbank-CPU je Anfrage alt | neu |
| --- | ---: | ---: | ---: | ---: |
| `search-sort-author` | 490 ms | 395 ms | 74,8 ms | 61,3 ms |
| `sort-author-asc` | 391 ms | 291 ms | 59,3 ms | 44,8 ms |

Die Kurzprüfung `smoke` lief dreimal abwechselnd mit alter und neuer Fassung. Angegeben
sind p50 / p95 in Millisekunden:

| Szenario | Alt 1 | Neu 1 | Alt 2 | Neu 2 | Alt 3 | Neu 3 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `all` | 114 / 198 | 215 / 304 | 181 / 200 | 110 / 197 | 111 / 197 | 113 / 197 |
| `full-page` | 113 / 195 | 279 / 309 | 172 / 200 | 113 / 198 | 110 / 197 | 111 / 194 |
| `status-owned` | 295 / 392 | 304 / 399 | 301 / 398 | 296 / 390 | 300 / 395 | 297 / 393 |
| `condition-range` | 298 / 395 | 300 / 399 | 390 / 500 | 299 / 394 | 306 / 401 | 299 / 392 |
| `q-0` | 201 / 291 | 203 / 292 | 267 / 382 | 202 / 295 | 208 / 298 | 201 / 294 |
| `sort-title-asc` | 283 / 319 | 311 / 488 | 297 / 414 | 211 / 303 | 286 / 393 | 209 / 308 |
| `sort-title-desc` | 289 / 397 | 305 / 404 | 299 / 399 | 214 / 381 | 286 / 386 | 209 / 305 |
| `sort-author-asc` | 305 / 407 | 408 / 585 | 306 / 401 | 205 / 299 | 298 / 396 | 209 / 298 |
| `sort-author-desc` | 304 / 403 | – | 307 / 406 | 207 / 299 | 301 / 398 | 205 / 299 |
| `search-sort-author` | 390 / 493 | – | 402 / 497 | 300 / 393 | 391 / 494 | 299 / 395 |
| `author-last-page` | 301 / 401 | – | 313 / 481 | 209 / 301 | 303 / 402 | 211 / 300 |
| `missing-sort-author-asc` | 116 / 199 | – | 190 / 205 | 182 / 200 | 187 / 202 | 184 / 200 |

Der erste Lauf der neuen Fassung (`08c78b12144d4b599d46bd024e721f01`) ist **nicht
bestanden**: `sort-author-asc` erreichte p95 585 ms, danach brach der Runner ab. In
diesem Lauf waren bereits die davor gemessenen, unveränderten Szenarien `all` und
`full-page` etwa doppelt so langsam wie in den übrigen Läufen. Das spricht für eine
vorübergehend langsamere Umgebung; die genaue Ursache ist nicht belegt. Der Lauf zählt
nicht als Nachweis der Verbesserung. Er zeigt, dass eine deutlich langsamere Umgebung
die Grenze weiterhin überschreiten kann.

Auch der zweite Lauf der alten Fassung war gestört (mittlere Gesamtauslastung 63 %);
sein p95 bei `condition-range` lag gerundet bei 500 ms, aber noch unter der Grenze.

In den beiden bestandenen Läufen der neuen Fassung erreicht `search-sort-author` p95
393 und 395 ms statt 493 bis 497 ms. Die übrigen Autorensortierungen der eigenen
Sammlung sinken von rund 400 auf rund 300 ms. Kein Szenario liegt dort über dem Bereich
der alten Läufe. Auch die Titelsortierung war dort schneller, obwohl ihr SQL unverändert ist; dieser Unterschied
wird nicht der Änderung zugerechnet.

Zusätzlich liefen alle Szenarien mit geänderter Abfrage in beiden Datenphasen und mit
beiden Parallelitäten des Profils `full`. Alle 16 Messreihen bestehen mit alter und
neuer Fassung (p50 / p95 in Millisekunden):

| Szenario | Datenbestand | Parallelität | Alt | Neu |
| --- | --- | ---: | ---: | ---: |
| `sort-author-asc` | 10.000 eigene | 1 | 46 / 59 | 38 / 47 |
| `sort-author-asc` | 10.000 eigene | 5 | 302 / 397 | 211 / 302 |
| `sort-author-asc` | Zusätzlich 100.000 fremde | 1 | 47 / 57 | 36 / 44 |
| `sort-author-asc` | Zusätzlich 100.000 fremde | 5 | 296 / 390 | 206 / 297 |
| `sort-author-desc` | 10.000 eigene | 1 | 47 / 66 | 37 / 50 |
| `sort-author-desc` | 10.000 eigene | 5 | 303 / 404 | 209 / 299 |
| `sort-author-desc` | Zusätzlich 100.000 fremde | 1 | 45 / 60 | 36 / 45 |
| `sort-author-desc` | Zusätzlich 100.000 fremde | 5 | 297 / 391 | 216 / 301 |
| `search-sort-author` | 10.000 eigene | 1 | 58 / 79 | 48 / 64 |
| `search-sort-author` | 10.000 eigene | 5 | 394 / 492 | 303 / 400 |
| `search-sort-author` | Zusätzlich 100.000 fremde | 1 | 57 / 81 | 48 / 63 |
| `search-sort-author` | Zusätzlich 100.000 fremde | 5 | 394 / 489 | 302 / 399 |
| `author-last-page` | 10.000 eigene | 1 | 47 / 63 | 36 / 45 |
| `author-last-page` | 10.000 eigene | 5 | 304 / 399 | 214 / 302 |
| `author-last-page` | Zusätzlich 100.000 fremde | 1 | 50 / 67 | 37 / 48 |
| `author-last-page` | Zusätzlich 100.000 fremde | 5 | 301 / 398 | 290 / 308 |

Diese Auswahl ersetzt keinen vollständigen Lauf mit 252 Messreihen; er erfolgt auf
`main`. Die Rohdaten liegen lokal unter `performance-results/author-sort-20261225/`.

### Fehlgeschlagener CI-Lauf auf einem langsamen Runner

Der erste CI-Lauf der Änderung (`51838212725`, Commit `cffc943`) ist **nicht bestanden**:
`sort-author-asc` erreichte p95 609 ms. Der Runner verwendete einen AMD EPYC 7763; die
beiden Vergleichsläufe vom selben Tag mit der alten Fassung liefen auf Intel Xeon 6975P-C
und 6973P-C. Folgende Befunde sprechen für den Runner als Ursache:

- Auch Szenarien mit unverändertem SQL waren deutlich langsamer. `all` erreichte p95
  383 ms, in 13 früheren CI-Läufen höchstens 207 ms. Die Titelsortierung lag mit 495 und
  491 ms bereits knapp unter der Grenze.
- Ohne parallele Last benötigten unveränderte Trefferabfragen auf dem EPYC bei gleichem
  Plan etwa das 1,4- bis 1,8-Fache.
- Schon vor der Messung dauerte das Kompilieren des Backends 67 statt rund 46 Sekunden.
- Der Abfrageplan kippt nicht: Bei 268 Neuberechnungen der Tabellenstatistik behielt die
  neue Autorensortierung ihren Plan. Bei der breiten Suche traten zwei fast gleich
  schnelle Pläne auf (Median 28,9 und 29,3 ms).

Zur Gegenprobe liefen beide Fassungen lokal abwechselnd gegen dieselbe Datenbank, wobei
Datenbank und Backends nur 0,6 statt 1,0 CPU erhielten (p50 / p95 in Millisekunden, fünf
Worker, 120 Anfragen je Fassung):

| Szenario | Alt | Neu |
| --- | ---: | ---: |
| `all` (unverändert) | 203 / 299 | 200 / 299 |
| `sort-title-asc` (unverändert) | 391 / 502 | 392 / 599 |
| `sort-author-asc` | 449 / 604 | 305 / 494 |
| `search-sort-author` | 592 / 708 | 487 / 605 |

Die neue Fassung ist also auch bei knapper CPU schneller, hält die Grenze dort aber nicht
in jedem Szenario ein. Dasselbe gilt für die unveränderte Titelsortierung. Ob der Lauf
besteht, hängt damit weiterhin auch von der zugeteilten Hardware ab.

## Vergleich mit der veröffentlichten Version vom 26. Dezember 2026

GitHub teilt Runner mit sehr unterschiedlichen Prozessoren zu. Von 23 ausgewerteten
CI-Läufen verfehlten drei die Grenze, mindestens zwei davon auf einem AMD EPYC 7763. Ein
Lauf konnte deshalb scheitern, obwohl die Änderung nichts verlangsamt hatte. Die Grenze
von p95 < 500 ms, Stichproben, Szenarien und Ressourcenlimits bleiben unverändert.

### Entscheidung nach einer verfehlten Grenze

Solange alle Szenarien unter 500 ms bleiben, ändert sich nichts. Verfehlt eines die
Grenze, startet der Runner zusätzlich das zuletzt veröffentlichte Backend
(`ghcr.io/mcnamara84/lilly-backend:main`) auf derselben Maschine und derselben Datenbank.
Beide Versionen beantworten abwechselnd je zehn Blöcke mit 40 Anfragen. Verglichen werden
p95 und die CPU-Zeit von Datenbank und Backend je Anfrage:

| Ergebnis des Vergleichs | Folge |
| --- | --- |
| Die veröffentlichte Version bleibt unter 500 ms | Nicht bestanden |
| Die Änderung benötigt mehr als 15 % mehr CPU-Zeit je Anfrage | Nicht bestanden |
| Neue Migrationen ändern eine Tabelle der Sammlungssuche | Nicht bestanden, kein Vergleich möglich |
| Der Vergleich selbst scheitert | Nicht bestanden |
| Sonst: Auch die veröffentlichte Version verfehlt die Grenze | Runner zu langsam, Wiederholung auf einem neuen Runner |

Es gibt höchstens drei Durchgänge. Bestanden ist die Prüfung nur mit einem vollständigen
Durchgang unter der Grenze; waren alle drei Runner zu langsam, scheitert sie. Nicht
benötigte Durchgänge laufen leer durch, statt übersprungen zu werden, weil GitHub sonst
auch das Deployment überspringen könnte. Der stabile Prüfjob heißt weiterhin
`Collection Performance / Collection search p95`. Die Artefakte heißen
`collection-performance-1` bis `-3`.

### Warum CPU-Zeit und eine gemeinsame Datenbank

- **CPU-Zeit statt p95:** Wegen der CPU-Quote springt p95 in Stufen von rund 100 ms.
  Zwischen Blöcken mit identischem SQL wich p95 um bis zu 37 % ab, die CPU-Zeit um bis zu
  15 %.
- **Gemeinsame Datenbank:** Mit zwei getrennt befüllten Datenbanken wurde eine bekannte
  Verlangsamung nicht erkannt (Verhältnis 1,02 statt rund 1,2).
- **Zehn Blöcke und Mittelwert:** Mit fünf Blöcken und Median hätte die Regel die
  langsamere breite Suche nach einer Simulation mit den Messwerten in 39 % der Fälle
  übersehen, mit zehn Blöcken und Mittelwert in 5 %.

Verworfen wurden eine an die Runner-Geschwindigkeit angepasste Grenze und eine
Wiederholung jedes Fehlers. Runner sind nicht gleichmäßig langsamer: Bei 22 Läufen lag
eine solche Vorhersage zwischen rund der Hälfte und dem Doppelten des tatsächlichen
Werts. Eine Wiederholung ohne Vergleich könnte echte Verlangsamungen durchlassen.

### Änderungen mit neuen Migrationen (27. Dezember 2026)

Bis zum 27. Dezember 2026 war eine Änderung mit neuen Migrationen nicht vergleichbar: Das
veröffentlichte Backend bricht beim Start ab, sobald `_sqlx_migrations` eine ihm unbekannte
Version enthält. Dadurch scheiterten zwei Pull Requests auf langsamen Runnern:

| Lauf | Prozessor | `sort-author-asc` p95 | Abbruch des Vergleichs |
| --- | --- | ---: | --- |
| [51943129285](https://github.com/McNamara84/lilly/actions/runs/51943129285) | Intel Xeon Platinum 8573C | 587 ms | `VersionMissing(20261226000003)` |
| [52048635828](https://github.com/McNamara84/lilly/actions/runs/52048635828) | AMD EPYC 7763 | 681 ms | `VersionMissing(20261226000006)` |

Der zweite Lauf bestand bei der Wiederholung auf einem Intel Xeon 6975P-C mit 192 ms.

Nicht das neue Schema verhindert den Start, sondern nur der unbekannte Eintrag. Verfehlt ein
Szenario die Grenze, geht der Vergleich deshalb so vor:

1. Das veröffentlichte Backend startet auf einer zweiten, leeren Datenbank desselben Servers
   und legt dort sein eigenes Schema an.
2. Die Definitionen aller Tabellen der Sammlungssuche (`series`, `editions`, `issues`, `novels`,
   `issue_novels`, `persons`, `issue_persons`, `collection_entries`) werden zwischen beiden
   Datenbanken verglichen, soweit die veröffentlichte Version sie kennt,
   einschließlich Spalten, Indizes und Constraints.
3. Weicht eine Tabelle ab, endet der Vergleich und die verfehlte Grenze zählt als Fehler.
4. Sonst entfernt der Runner die unbekannten Einträge aus `_sqlx_migrations` der
   gemeinsamen Datenbank. Das neue Schema bleibt bestehen. Das veröffentlichte Backend
   startet dort neu, und der Vergleich läuft unverändert ab.

Der Eingriff betrifft nur die Wegwerf-Datenbank des Messlaufs. Der Messlauf endet nach dem
Vergleich in jedem Fall, sodass kein weiteres Backend mit den gekürzten Einträgen startet.

**Warum die Tabellen gleich sein müssen:** Verlangsamt eine Migration die Suche, etwa durch
einen entfernten Index, trifft das auf der gemeinsamen Datenbank auch die veröffentlichte
Version. Beide wären gleich langsam, und die Änderung sähe wie ein langsamer Runner aus. Liest
die Suche dagegen neue Tabellen, entsteht der Aufwand nur bei der Änderung und erhöht das
CPU-Verhältnis.

**Warum die Tabellenliste vollständig bleibt:** Jeder Messlauf, auch ein schneller, liest die
ausgeführten SQL-Abfragen aus. Nennt eine davon eine Tabelle, die in der Liste `SEARCH_TABLES`
fehlt, scheitert der Lauf. `users` gehört nicht dazu: Die Sitzungsprüfung liest dort je Anfrage
nur eine Zeile über den Primärschlüssel.

Verworfen wurden:

- **Ein Vergleichs-Backend aus dem Basis-Commit und den neuen Migrationen:** Es würde ebenfalls
  alten Code auf dem neuen Schema messen, aber auf jedem langsamen Runner einen weiteren
  Release-Build benötigen, und das innerhalb der 20 Minuten des Kurzlaufs. Verglichen würde
  außerdem ein nachgebautes statt des veröffentlichten Images. Die Prüfung der Tabellen wäre
  trotzdem nötig.
- **Ein Backend, das unbekannte Migrationen ignoriert:** Das würde einen Schutz im
  Produktivbetrieb für ein Messproblem aufgeben.
- **Eine eigene befüllte Datenbank mit dem alten Schema:** Getrennt befüllte Datenbanken
  verdeckten schon früher eine bekannte Verlangsamung, siehe oben.

### Nachweis mit bekannten Fällen

Der echte Runner lief gegen Container mit 0,6 statt 1,0 CPU, damit die Grenze verfehlt
wird. „Alt“ ist `f1a4e80` mit der langsameren Autorensortierung, „neu“ ist `fbcc05e`:

| Änderung / Vergleichsversion | Szenario | p95 | CPU-Verhältnis | Ergebnis |
| --- | --- | ---: | ---: | --- |
| Alt / neu (langsamer) | `search-sort-author` | 999 / 891 ms | 1,18 | Nicht bestanden |
| Alt / neu (langsamer) | `sort-author-asc` | 693 / 500 ms | 1,31 | Nicht bestanden |
| Neu / alt (schneller) | `search-sort-author` | 691 / 891 ms | 0,79 | Runner zu langsam |
| Neu / neu (identisch) | `sort-title-asc` | 602 / 601 ms | 1,03 | Runner zu langsam |
| Neu / veröffentlichtes Image (gleiches SQL) | `sort-title-asc` | 704 / 620 ms | 1,08 | Runner zu langsam |
| Datenbank mit neuerer Migration (bis 27. Dezember 2026) | `sort-title-asc` | – | – | Nicht bestanden |

Alle sechs Urteile entsprechen der damaligen Erwartung. Ein normaler Kurzlauf mit voller CPU
besteht ohne Vergleich; der höchste p95 lag bei 416 ms (`status-owned`). Die Wiederholung auf
mehreren GitHub-Runnern ließ sich lokal nicht ausführen; geprüft wurden dort die Syntax der
Workflows und die Auswertung aller Rückgabewerte.

Am 27. Dezember 2026 kamen Fälle mit neuen Migrationen hinzu, diesmal mit 0,5 CPU je
Container und `sort-author-asc`. Vergleichsversion war das veröffentlichte Image zu `f4acfa9`,
gegen das auch der Pull Request 166 gemessen wurde. Alle Änderungen enthalten dessen beide
Migrationen `20261226000006` und `20261226000007`:

| Änderung | p95 | CPU-Verhältnis | Ergebnis |
| --- | ---: | ---: | --- |
| `a38268a` (Pull Request 166, gleiches Such-SQL) | 690 / 609 ms | 1,01 | Runner zu langsam |
| `a38268a` mit der langsameren Autorensortierung aus `f1a4e80` | 890 / 693 ms | 1,28 | Nicht bestanden |
| `a38268a` mit einer Migration, die einen Index von `issue_persons` entfernt | – | – | Nicht bestanden |
| Dieselbe Indexänderung, Tabellenprüfung zum Test abgeschaltet | 602 / 603 ms | 0,98 | Runner zu langsam |

Die letzte Zeile zeigt, warum die Tabellenprüfung nötig ist: Beide Versionen messen das
geänderte Schema, und das Verhältnis bleibt bei rund 1, gleich wie teuer die Migration ist.
Der entfernte Index selbst verlangsamt die heutige Abfrage nicht messbar.

Ohne neue Migrationen arbeitet der Vergleich wie bisher: `a38268a` gegen sich selbst ergab bei
`sort-title-asc` 799 / 794 ms und das Verhältnis 1,05, also „Runner zu langsam“. Die Liste der
Suchtabellen passt zu allen 126 Abfragen der 63 Szenarien des vollständigen Profils.

### Grenzen des Verfahrens

- Eine Verlangsamung nahe 15 % kann je nach Streuung in beide Richtungen beurteilt werden.
- Ist die veröffentlichte Version genauso langsam, gilt der Runner als Ursache. Ein
  bereits vorhandenes Problem fällt dann nur durch die unabhängige Planprüfung auf.
- Ändern neue Migrationen eine Tabelle der Sammlungssuche, gibt es keinen fairen Vergleich.
  Die verfehlte Grenze zählt dann als Fehler, auch wenn nur der Runner langsam war oder die
  Tabellenänderung harmlos ist. Der Bericht nennt die betroffenen Tabellen.
- Kommt das veröffentlichte Backend mit dem neuen Schema nicht zurecht, etwa weil eine
  Migration eine Spalte der Anmeldung entfernt, scheitert der Vergleich. Auch das zählt als
  Fehler.
- Änderungen an `users` werden nicht geprüft, weil der eine Zugriff je Anfrage gegenüber der
  Suche nicht ins Gewicht fällt.
- Eine kurze Störung, die beim Vergleich schon vorbei ist, gilt ebenfalls als Fehler, weil
  die veröffentlichte Version die Grenze dann einhält.

Die Rohdaten liegen lokal unter `performance-results/runner-gate-20261226/` und
`performance-results/runner-speed-20261226/`.

## Sammlungssuche mit weiteren Auflagen vom 27. Dezember 2026

Mit den vier weiteren Auflagen von John Sinclair ([Issue 177](https://github.com/McNamara84/lilly/issues/177))
wuchs der Testbestand von 7.000 auf 8.593 sichtbare Hefte (Fixture-Version 5). Die Kurzprüfung bestand, drei
vollständige Läufe dagegen nicht:

| Lauf | Bestandene Messreihen | Fehler |
| --- | ---: | --- |
| `26e3d1ef3bd7478fa3510ccf1b72c8b3` | 39 | Autorenfilter (`author-0`), fünf Worker: p95 585 ms |
| `a4d50c7547694be09a0a6a8a2ae0c143`, mit korrigiertem Autorenfilter | 129 | Fehlende Hefte der 2. Auflage (`missing-edition-2`), fünf Worker: p95 795 ms |
| `c9570e647b64426589cdef45ffa3bf7f`, zusätzlich mit korrigierten Fehllisten und Zählung | 260 von 260 | Browserprüfung in WebKit; Filter nach Besitzstatus und Zustand nur knapp unter der Grenze (bis 495 ms) |

Die folgenden vier Änderungen an der Suche haben denselben Anlass: MariaDB wählte die Reihenfolge der Tabellen selbst und
las dabei Teile des Katalogs, die mit der Anfrage nichts zu tun haben. Mit jeder weiteren Auflage wächst dieser Anteil.

### Autorenfilter

MariaDB weiß nicht, auf wie viele Namen ein Suchmuster passt, und suchte die Reihenfolge bei jeder Ausführung neu.
Unter Last wählte es dabei oft eine, die es selbst als teurer einschätzte:

| Reihenfolge | Geschätzte Kosten | Gelesene Zeilen der Zählabfrage |
| --- | ---: | ---: |
| Passende Personen, ihre Hefte, eigene Einträge | 13,2 | 10.200 |
| Autoren des gesamten Katalogs, erst danach der Name | 29,5 bis 40,3 | bis zu 50.300 |

Eine der schlechten Reihenfolgen las außerdem die Einträge aller Nutzer zu einem Heft. Der Filter steht deshalb nicht
mehr als `EXISTS` in der Bedingung. Trefferliste und Zählung beginnen jetzt mit den passenden Personen, danach folgen
deren Hefte und die eigenen Einträge. Reihenfolge und Indizes sind festgelegt.

Die Fassung hat einen Preis: Sie sucht immer alle Hefte der passenden Autoren. Bei einer Sammlung mit zwei
Einträgen dauert die Abfrage deshalb 3 bis 4 statt 0,5 ms, bei einem Muster, das auf fast alle Autoren passt,
12 ms. Das ist gegenüber Ausreißern von über 100 ms vertretbar.

### Fehlende Hefte

Ob ein Heft fehlt, ist der teure Teil dieser Abfrage: Sie sucht das Heft und seine Romane in den eigenen Einträgen.
MariaDB prüfte das für Hefte aller Auflagen und schloss die falschen Auflagen erst danach aus. Für die 787 Hefte der
2. Auflage waren es 3.294 Prüfungen. Die Abfrage geht jetzt immer von der Serie über die gesuchte Auflage zu deren
Heften. Ein Autorenfilter schränkt diese Hefte anschließend ein.

### Zählung der breiten Suche

Ohne Bedingung an die eigenen Einträge zählt die Abfrage jetzt zuerst die Exemplare je Heft und prüft danach die
Hefte. Bisher galt das nur für die Ansicht ohne Filter; die breite Suche las dagegen den ganzen Katalog. Sie blieb
damit zwar unter der Grenze, aber mit p95 zwischen 489 und 498 ms nur knapp. Filter nach Besitzstatus und Zustand
zählen weiter die einzelnen Einträge, weil das dort schneller ist (4 statt 10 ms beim Besitzstatus).

### Eigene Einträge zuerst

Bei Filtern nach Besitzstatus und Zustand ging MariaDB von den Heften aus und las zu jedem Heft auch die Einträge
anderer Nutzer. Mit 100.000 fremden Einträgen lag p95 dadurch zwischen 482 und 495 ms. Jede Suche in den eigenen
Exemplaren beginnt jetzt mit den eigenen Einträgen und verwendet dafür immer denselben Index. Nur der Autorenfilter
beginnt weiter mit den Personen.

Auch das hat einen Preis: Sucht jemand nach einem seltenen Titel oder nach einer kleinen Auflage, war der Weg über die
Hefte kürzer. Diese Abfragen dauern einzeln 10 statt 5 ms. Auch ohne fremde Einträge war der alte Weg beim Besitzstatus
schneller: p95 stieg dort mit fünf Workern von 103 auf 284 ms (`status-owned`). Dafür hängt die Zeit jetzt nicht mehr
davon ab, wie viele Einträge andere Nutzer haben.

### Messergebnisse

Alle Werte gelten für fünf Worker, 10.000 eigene Einträge und den neuen Testbestand. Die erste Tabelle zeigt die
ersten drei Änderungen ohne fremde Einträge. Bei ihren letzten drei Szenarien bearbeiteten zwei Stapel mit alter und
neuer Fassung abwechselnd je drei Blöcke, bei den übrigen liefen beide Fassungen nacheinander:

| Szenario | p95 vorher | p95 nachher | Datenbank-CPU je Anfrage vorher | nachher |
| --- | ---: | ---: | ---: | ---: |
| `author-0` | 401 bis 496 ms | 107 bis 184 ms | 101 bis 123 ms | 47 bis 52 ms |
| `missing-edition-2` | 795 ms | 197 ms | – | – |
| `missing-john-sinclair` | 396 ms | 201 ms | – | – |
| `search-sort-author` | 494 bis 498 ms | 398 bis 401 ms | 75 bis 79 ms | 63 bis 64 ms |
| `q-0` | 489 bis 493 ms | 389 bis 395 ms | 76 bis 77 ms | 55 bis 58 ms |
| `title-0` | 303 bis 484 ms | 309 bis 381 ms | 51 bis 71 ms | 50 bis 53 ms |

`sort-author-asc` blieb im selben Vergleich bei rund 305 ms. Eine Störung des Rechners erklärt die Unterschiede damit
nicht.

Die zweite Tabelle zeigt die vierte Änderung mit 100.000 fremden Einträgen:

| Szenario | p95 vorher | p95 nachher | Datenbank-CPU je Anfrage vorher | nachher |
| --- | ---: | ---: | ---: | ---: |
| `status-owned` | 407 ms | 286 ms | 66 ms | 40 ms |
| `status-duplicate` | 401 ms | 286 ms | 67 ms | 40 ms |
| `condition-Z1` | 486 ms | 206 ms | 71 ms | 35 ms |
| `condition-range` | 489 ms | 297 ms | 73 ms | 45 ms |
| `combined-status` | 305 ms | 203 ms | 51 ms | 35 ms |
| `all` | 287 ms | 196 ms | 39 ms | 30 ms |
| `title-0` | 295 ms | 205 ms | 45 ms | 36 ms |
| `q-0` | 301 ms | 280 ms | 49 ms | 38 ms |
| `sort-title-asc` | 391 ms | 364 ms | 58 ms | 50 ms |
| `search-sort-author` | 398 ms | 396 ms | 63 ms | 60 ms |
| `title-1` (seltener Titel) | 101 ms | 187 ms | 16 ms | 23 ms |
| `edition-2` (kleine Auflage) | 194 ms | 301 ms | 27 ms | 48 ms |

### Browserprüfung

Im dritten Lauf blieb die Sammlung in WebKit länger als fünf Sekunden leer. Dafür gab es zwei Ursachen, beide
hängen an der größeren Offline-Kopie:

- Traf die Kopie vor der ersten Seite der Sammlung ein, schrieb LILLY alle Hefte und Einträge in einem Zug. So lange
  reagierte die Seite nicht. LILLY schreibt jetzt in Paketen zu 250 Datensätzen; die Wirkung steht in der
  [PWA-Abnahme](pwa-performance-acceptance.md#größerer-katalog-durch-weitere-auflagen-27-dezember-2026).
- Die Tests prüfen jede Antwort gegen die API-Beschreibung und reichten die Kopie dafür als fertiges Objekt an
  Playwright weiter. Unter Linux hielt das alle anderen Antworten mehrere Sekunden auf. Jetzt geht der Text
  der Antwort hinüber und wird erst dort gelesen. Geprüft wird unverändert jede Antwort.

Vorher scheiterte der betroffene Test unter Linux in 10 von 10 Läufen, danach bestand er in Chromium, Firefox und WebKit
je zehnmal, in WebKit unter Windows ebenfalls zehnmal.

### Abschließender Volllauf

Lauf `8209df4b6dcc4b80beb46cd922d40b5d` vom 28. Dezember 2026 enthält alle Änderungen und hat **bestanden**: alle
260 Messreihen mit 52.000 Antworten ohne Fehler, alle Abfragepläne und die Browserprüfung mit 10.000 Einträgen in Chromium,
Firefox und WebKit. Er dauerte 32 Minuten.

| Höchster p95 mit fünf Workern | Vorheriger Lauf `c9570e64…` | Abschließender Lauf |
| --- | ---: | ---: |
| Nur eigene Einträge | 406 ms (`sort-title-desc`) | 405 ms (`search-sort-author`) |
| Mit 100.000 fremden Einträgen | 495 ms (`condition-range`) | 397 ms (`search-sort-author`) |

Über 400 ms liegt nur noch eine Messreihe, vorher waren es zwölf. Mit einem Worker bleibt jede unter 75 ms.

### Folgen für die Prüfung

- Datenbanktests prüfen die festgelegten Reihenfolgen: Autorenfilter ab den Personen, fehlende Hefte ab der Auflage, alle
  übrigen Suchen ab den eigenen Einträgen.
- Ein weiterer Test vergleicht Zählung und Trefferliste bei mehreren Exemplaren eines Heftes.
- Ein Frontendtest prüft, dass die Offline-Kopie in Paketen geschrieben wird.
- Die Kurzprüfung enthält jetzt auch `author-0`. Bisher wäre dieser Fehler erst nach dem Merge aufgefallen.
- Die Grenzen für p95 und gelesene Zeilen sind unverändert.
- Die Suche nach Wünschen auf der Tauschseite ist ähnlich aufgebaut wie die nach fehlenden Heften. Sie blieb mit
  höchstens 25 ms je Abfrage unverändert.
