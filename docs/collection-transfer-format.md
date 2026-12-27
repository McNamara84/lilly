# Sammlung übertragen: CSV und JSON, Version 2

Die Seite `/collection/import` bietet Vorlagen, eine Vorschau und den Export der
gesamten eigenen Sammlung. Aktuelle Suchfilter begrenzen den Export nicht.
Alle Operationen benötigen ein aktives angemeldetes Konto und eine Onlineverbindung.
Ausstehende lokale Änderungen und Offline-Konflikte werden vor der Übertragung geprüft.

Version 2 ersetzt die frei eingegebene Editionsbezeichnung durch die Auflage aus dem Katalog. Dateien der
Version 1 werden mit `unsupported_format_version` abgelehnt, weil sich ihr Freitext keiner Auflage zuordnen
lässt. Bitte die Sammlung neu exportieren oder die aktuelle Vorlage verwenden.

## Exemplaridentität und Konflikte

`copy_key` bezeichnet dauerhaft ein persönliches Exemplar. Eine manuell gepflegte
Vorlage kann beispielsweise `bestand-0001` verwenden; heruntergeladene Kennungen
werden unverändert übernommen. Zulässig sind 1–128 ASCII-Buchstaben, Ziffern sowie
Punkt, Unterstrich, Doppelpunkt und Bindestrich. Groß-/Kleinschreibung ist relevant.
Die Kennung ist kein Zugangsschlüssel und wird immer innerhalb des aktuellen Kontos
ausgewertet. Nutzer- oder Datenbank-IDs können kein anderes Zielkonto auswählen.

Die Heftreferenz besteht aus `series_slug`, `edition` und `issue_number`, weil jede
Auflage ihre Hefte selbst nummeriert. Slugs und Auflagenschlüssel verwenden
ASCII-Buchstaben, Ziffern und Bindestriche; Slugs werden kleingeschrieben normalisiert.
Quellenreferenzen ergänzen die Identität, wenn beide Teile vorhanden sind.
Der Import erzeugt keine unbekannten Kataloghefte und aktiviert keine Serien.

| Situation | Ergebnis |
| --- | --- |
| Neue Kennung, bekanntes aktives Heft, freie Exemplarnummer | Neues Exemplar mit seinen eigenen Daten. |
| Bekannte Kennung und gleiche normalisierte Daten | Übersprungen; kein Duplikat. |
| Bekannte Kennung und andere Daten | Konflikt; der vorhandene Eintrag bleibt erhalten. |
| Bekannte Kennung eines gelöschten oder abgegebenen Exemplars | Konflikt `entry_removed`; keine unbemerkte Wiederanlage aus einer alten Datei. |
| Neue Kennung bei belegter Exemplarnummer | Konflikt `copy_number_occupied`; die Nummer wird nicht still umgebogen. |
| Identische Zeile mehrfach in derselben Datei | Nur die erste wird verarbeitet; weitere werden als Dateiduplikate ausgewiesen. |
| Gleiche Kennung mit widersprüchlichen Zeilen | Alle betreffenden Zeilen sind Konflikte. |

Die Auflage allein identifiziert kein Exemplar: Zwei Kopien dürfen dieselbe Auflage
haben. Die Exemplarnummer liegt zwischen 1 und 255 und ist je Nutzer/Heft eindeutig.
Beim Entfernen bleibt eine kontogebundene Löschmarkierung der Kennung erhalten.
Bei einer Kontolöschung wird auch diese Zuordnung gelöscht.

## JSON

```json
{
  "format": "lilly.collection",
  "format_version": 2,
  "exported_at": null,
  "entries": [
    {
      "copy_key": "bestand-0001",
      "series_slug": "maddrax",
      "edition": "1",
      "issue_number": 1,
      "copy_number": 1,
      "status": "owned",
      "edition_specified": true,
      "condition_grade": "Z2",
      "notes": "Eigene Zustandsnotiz"
    }
  ]
}
```

`format`, `format_version` und `entries` sind erforderlich. `exported_at` ist ein
informativer UTC-Zeitpunkt oder `null`; bei manuellen Dateien darf das Feld fehlen.
Eine leere Sammlung wird als leere Liste exportiert.

## Felder je Exemplar

| Feld | Inhalt |
| --- | --- |
| `copy_key` | Erforderliche dauerhafte Exemplar-Kennung. |
| `series_slug`, `issue_number` | Erforderliche Heftreferenz; positive ganze Heftnummer. |
| `edition` | Optionaler Schlüssel der Auflage, zum Beispiel `2`. Ohne Angabe gilt die Hauptauflage. |
| `copy_number` | Erforderliche ganze Exemplarnummer 1–255. |
| `status` | Erforderlich: `owned`, `duplicate` oder `wanted`. |
| `edition_specified` | Optional. `false` bedeutet „Auflage unbekannt“, bei Wünschen „Jede Auflage“. Ohne Angabe gilt `true`, bei Wünschen ohne `edition` dagegen `false`. Bei Serien mit nur einer aktiven Auflage ist der Wert immer `true`. |
| `condition_grade` | `Z0`–`Z4`; erforderlich für `owned` und `duplicate`, bei `wanted` optional. |
| `notes` | Optional, höchstens 10.000 Unicode-Zeichen nach der bestehenden Normalisierung. |
| `source_key`, `source_record_id` | Optionales Paar. Gelieferte Werte müssen zur Heftreferenz passen. Unvollständige historische Katalogreferenzen werden beim Export als leeres Paar ausgegeben. |
| `series_name`, `title` | Optionale Orientierung aus dem Export. Diese Felder verändern keine Katalogmetadaten und entscheiden nicht über die Exemplaridentität. |

Fehlende optionale JSON-Felder und `null` bezeichnen keinen Wert. Die Notiz
wird wie bei gewöhnlicher Sammlungsbearbeitung normalisiert. Unbekannte Felder
werden abgelehnt. Das gilt insbesondere für vermeintliche Nutzer-, Preis- oder
Kontrollfelder. Fotos gehören nicht zum Sammlungsimport; eigene gespeicherte Dateien
sind in der persönlichen Datenauskunft enthalten.

## CSV

CSV verwendet UTF-8, Semikolon und eine Kopfzeile. Der Export enthält ein UTF-8-BOM;
beim Import wird das Format mit und ohne BOM akzeptiert. Die Pflichtspalten heißen:

```text
format_version;copy_key;series_slug;issue_number;copy_number;status
```

Die optionalen Spalten entsprechen den obigen Feldern. Der Export ergänzt außerdem
`text_encoding`. Die Spalten können in beliebiger Reihenfolge stehen und dürfen
jeweils nur einmal vorkommen. Jeder Datensatz muss genauso viele Felder haben wie
die Kopfzeile. Optionale leere CSV-Zellen entsprechen `null`. Anführungszeichen
werden verdoppelt. Trennzeichen und Zeilenumbrüche innerhalb einer Zelle werden
korrekt zitiert.

```csv
format_version;copy_key;series_slug;edition;issue_number;copy_number;status;edition_specified;condition_grade;notes
2;bestand-0001;maddrax;1;1;1;owned;true;Z2;Eigene Zustandsnotiz
```

In einer manuellen Datei fehlt `text_encoding` oder hat den Wert `plain`. Dann
werden Texte wörtlich eingelesen. Der Export verwendet `spreadsheet-safe-v1`:
Textzellen mit führendem `=`, `+`, `-`, `@`, Apostroph oder ASCII-Leerraum erhalten
ein zusätzliches führendes Apostroph. Beim Einlesen dieses ausdrücklich markierten
Formats wird genau dieses zusätzliche Zeichen wieder entfernt. Damit werden
Formeln beim Öffnen in Tabellenprogrammen entschärft, ohne echte Apostrophe oder
Notizen beim Roundtrip zu verlieren. Version, Heft- und Exemplarnummer sind Zahlen.

## Vorschau, Fehler und Wiederholungen

Voreinstellung: maximal 10 MiB und 10.000 Datensätze je Datei. Der Betreiber kann
`DATA_IMPORT_MAX_BYTES` und `DATA_IMPORT_MAX_ROWS` anpassen. Eine Überschreitung wird
vollständig abgelehnt; die Datei wird nicht abgeschnitten.
Für die gesamte Multipart-Anfrage gilt das Dateilimit plus 64 KiB für
Feldheader und Rahmen.

Die Vorschau verändert die Sammlung nicht und gilt 30 Minuten. Ein neuer Upload
ersetzt eine noch unbestätigte vorherige Vorschau. Erst die ausdrückliche Bestätigung
reiht den Auftrag ein. Bei der Verarbeitung werden aktuelle Daten und Berechtigungen
erneut geprüft. Zwischenzeitliche Änderungen können neue Konflikte ergeben.

Lesbare ungültige Zeilen verhindern nicht die Übernahme anderer gültiger Zeilen.
Strukturell unlesbares JSON/CSV, ungültiges UTF-8, fremde Spalten und unbekannte
Formatversionen verhindern dagegen eine verlässliche Vorschau und werden als
Dateifehler gemeldet. Die Ergebnisse nennen Datensatznummer, Kennung, Status und
Fehlercode; lange private Freitexte werden nicht in Fehlermeldungen kopiert.

Jede erfolgreiche neue Zeile und ihr Ergebnisbeleg werden gemeinsam committed.
Ein Infrastrukturfehler unterbricht den Auftrag mit erkennbarem Teilstand und
markiert noch ausstehende neue Zeilen als fehlgeschlagen. Dieselbe Datei kann erneut
hochgeladen werden: Bereits übernommene Exemplare werden anhand ihrer Kennung erkannt.
Eine erneute Bestätigung desselben Auftrags startet keinen zweiten Import.

Die Auftragskennung steht nach einer Vorschau in der Seitenadresse. Ein Neuladen
holt den eigenen Auftrag erneut vom Server. Nach erfolgreicher Verarbeitung wird
der lokale Offline-Snapshot aktualisiert. Scheitert nur dieser lokale Schritt,
bleibt der Serverimport erfolgreich und die Oberfläche zeigt den Unterschied an.

Rohdateien liegen ausschließlich im privaten Transfer-Volume und werden nach
Abschluss, Abbruch oder Ablauf entfernt. Löschfehler werden wiederholt. Operative
Auftragsdaten werden spätestens nach sieben Tagen bereinigt.

API-Operationen und Fehlerantworten stehen im [API-Handbuch](api.md) und im
[generierten OpenAPI-Vertrag](openapi.json).
