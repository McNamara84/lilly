# Neuen Import-Adapter hinzufügen

Quellenspezifischer Code liegt ausschließlich im Crate `importer-adapters`. Das Crate
`importer-core` definiert nur den stabilen Vertrag, Datentypen, Normalisierung sowie die
wiederverwendbaren Vertrags- und Vollständigkeitsprüfungen. Das Backend kennt konkrete Adapter nur über
`lilly_importer_adapters::builtin_registry()`.

Eine Serie kommt nur in LILLY, wenn ihre Quelle nachweislich vollständig ist. Dieser Nachweis steht
in [Abschnitt 5](#5-vollständigkeit-nachweisen). Ist schon im Wiki erkennbar, dass Hefte fehlen, lohnt
sich die Arbeit am Adapter noch nicht.

## 1. Quelle und Identität festlegen

Vor dem ersten Netzwerkzugriff braucht jeder Adapter einen unveränderlichen
`SourceDescriptor`:

```rust
use lilly_importer_core::SourceDescriptor;

const DESCRIPTOR: SourceDescriptor = SourceDescriptor {
    source_key: "example-wiki",
    display_name: "Example Wiki",
    allowed_host: "wiki.example.org",
    series_name: "Example Series",
    series_slug: "example-series",
    series_record_id: "Series:Example",
    series_url: "https://wiki.example.org/Series:Example",
};
```

`source_key`, `series_slug` und `series_record_id` sind persistierte Identitäten. Eine
spätere Änderung benötigt eine Datenmigration. Alle Serien- und Heft-URLs müssen HTTPS
verwenden und exakt zu `allowed_host` gehören.

### Publikationslinie

Ein Adapter liest genau eine Publikationslinie Heft für Heft, also eine Heftfolge mit einer Zählung. Sie
ist die Hauptauflage der Serie. Neustarts und Ableger mit eigenen Romanen sind eigene Linien mit eigenem
Adapter und eigener Serie. Nachdrucke derselben Romane gehören als [weitere Auflage](#weitere-auflagen)
zur vorhandenen Serie, auch wenn sie anders gezählt werden.

Ohne Angabe gilt `PublicationLine::REGULAR`: reguläre Heftserie, Erstauflage, fortlaufend ab Heft 1. Bei
Abweichungen beschreibt `publication_line()` die Linie:

```rust
fn publication_line(&self) -> PublicationLine {
    PublicationLine {
        name: "Neue Serie von 2020",
        numbering: "Eigene Zählung ab Heft 1",
        // Only with a source that proves it.
        explained_gaps: &[ExplainedGap {
            first: 13,
            last: 13,
            reason: "Nie erschienen, laut Verlagsangabe in Heft 14",
        }],
        ..PublicationLine::REGULAR
    }
}
```

`requires_dates: false` ist allein den beiden Startserien vorbehalten, die es vor dieser Prüfung gab.

## 2. Trait implementieren

Die Implementierung kommt in `importer-adapters/src/adapters/<name>.rs` und erfüllt
`WikiAdapter` vollständig. Eine lauffähige Vorlage ist das
[Beispielmodul](../importer-adapters/src/adapters/example.rs): Es kommt ohne Netzwerk aus und
durchläuft in der CI Vertragsprüfung, Importdienst, Datenbank und Adminoberfläche.

```rust
use async_trait::async_trait;
use lilly_importer_core::{
    AdapterError, CoverFetchResult, IssueData, SeriesData, SourceDescriptor, WikiAdapter,
};

pub struct ExampleAdapter;

#[async_trait]
impl WikiAdapter for ExampleAdapter {
    fn name(&self) -> &str { "example" }
    fn display_name(&self) -> &str { "Example Series" }
    fn version(&self) -> &str { "1.0" }
    fn source_descriptor(&self) -> SourceDescriptor { DESCRIPTOR }
    // Only after docs/media-permissions.md lists the publisher and the series.
    fn covers_permitted(&self) -> bool { true }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        todo!()
    }

    async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
        todo!()
    }

    async fn fetch_issue_details(&self, number: u32) -> Result<IssueData, AdapterError> {
        todo!()
    }

    async fn fetch_cover(
        &self,
        number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        todo!()
    }
}
```

Ohne `covers_permitted()` gilt eine Serie als nicht freigegeben: Die Metadaten werden
importiert, Cover nicht. So bleibt es bei jedem Verlag, den die Freigabe nicht umfasst. Angaben zur
Lizenz einzelner Cover speichert LILLY nicht. Freigaben und das Vorgehen für ein Serienlogo stehen in
[media-permissions.md](media-permissions.md). Für Bastei-Serien liefert
`series_media::BASTEI_LUEBBE` den einheitlichen Verlagsnamen.

Der Cover-Abruf löst zuerst die technische Dateiidentität auf. Nur eine erfolgreiche,
eindeutige Quellantwort ohne kanonischen Kandidaten liefert `CoverFetchResult::Missing`; bei
passender `known_source_sha1` folgt `CoverFetchResult::Unchanged`, andernfalls `Downloaded`
mit Bilddaten und Identität. Mehrdeutige Antworten und alle Abruffehler müssen als
`AdapterError` zurückgegeben werden, damit die Orchestrierung ein vorhandenes Cover behält.
So kann sie Altbestände korrigieren, ohne unveränderte Bilddateien erneut zu laden.

Pflichtfelder eines Hefts sind positive Heftnummer, Titel, mindestens ein Autor
und vollständige Provenienz. Ein fehlendes oder ausdrücklich unbekanntes Erscheinungsdatum bleibt
`None` und verhindert den Import des Hefts nicht; vorhandene vollständige Angaben müssen gültig sein.
Ein späterer Vollscan ergänzt das Datum bei unveränderter Heft-ID. Neue Serien bestehen die
Vollständigkeitsprüfung aber nur, wenn jedes erschienene Heft ein Datum hat.

Autoren stammen aus den Angaben zum einzelnen Heft. Eine Angabe zur ganzen Serie darf der Adapter nur
übernehmen, wenn die Quelle eindeutig sagt, dass sie für alle Hefte gilt.

Adapter liefern Transportfehler als `AdapterError::Network`, nicht gefundene Datensätze als
`NotFound` und eine Antwort, die sich gar nicht als Heft interpretieren lässt, als `Parse`. Ausdrücklich temporäre Quellenausfälle
werden als `TemporarilyUnavailable` geliefert, damit die Orchestrierung begrenzt und mit
ansteigenden Pausen wiederholen kann. Eine syntaktisch interpretierbare
Antwort darf fehlende Pflichtfelder zunächst als leere Werte beziehungsweise `None` abbilden.
Die generische Orchestrierung ruft anschließend `normalize_and_validate_issue()` auf und
verwirft solche Teilrecords vor jeder Persistenz als recordbezogenen Fehler.

Für jede produktive Quelle sollen mindestens drei `reference_records()` gepflegt werden:
ein früher Datensatz, ein Datensatz aus der Mitte und ein aktueller Datensatz. Diese Werte
sind der fachliche Alarm bei unbeabsichtigten Mappingänderungen.

### Weitere Auflagen

Hat die Serie nur eine Auflage, entfällt dieser Abschnitt. Sonst beschreibt `editions()`, welche Romane eine
weitere Auflage unter welcher Nummer enthält. Der Import leitet ihre Hefte aus den Daten ab, die er für die
Hauptauflage ohnehin gelesen hat. Kein Roman wird dafür erneut abgerufen.

```rust
const REPRINTS: &str = "https://wiki.example.org/Reprints";

const EDITIONS: [EditionPlan; 1] = [EditionPlan {
    key: "2",
    name: "2. Auflage",
    identification: Some("grüner Rand"),
    source_url: REPRINTS,
    sections: &[
        // Issues 1 to 99 contain the novels of issues 47 to 145 of the main edition.
        EditionSection {
            first_number: 1,
            last_number: 99,
            first_novel: EditionNovel::Main(47),
            novels_per_issue: 1,
            // Issue 13 contains a novel that the main edition lacks.
            exceptions: &[EditionException {
                number: 13,
                novels: &[EditionNovel::Additional(1)],
                source: REPRINTS,
            }],
        },
        // Double issues 100/101 to 108/109.
        EditionSection {
            first_number: 100,
            last_number: 109,
            first_novel: EditionNovel::Main(146),
            novels_per_issue: 2,
            exceptions: &[],
        },
    ],
}];
```

- **Schlüssel:** `key` ist eine gespeicherte Identität und innerhalb der Serie eindeutig. `1` gehört der
  Hauptauflage. Aus `series_record_id`, Schlüssel und Nummer entsteht die feste Quellenidentität jedes
  Hefts, zum Beispiel `Series:Example#2-13`.
- **Name und Merkmal:** `name` und `identification` sehen Nutzer bei der Auswahl. Der Name steht auch im
  Hinweis „Cover: …“.
- **Abschnitt:** eine Folge von Nummern mit aufeinanderfolgenden Romanen. Bei jeder Verschiebung beginnt ein
  neuer. Ein Heft mit mehreren Romanen trägt ebenso viele Nummern.
- **Ausnahme:** ersetzt die Romane eines einzelnen Hefts und verschiebt die folgenden nicht. `number` ist die
  erste Nummer des Hefts, `source` der Beleg.
- **Zusätzliche Romane:** Fehlt ein Roman in der Hauptauflage, liefert ihn `fetch_additional_novel(number)`.
  Die Nummer vergibt der Adapter. Mehrere Auflagen dürfen denselben Roman nennen; er wird einmal abgerufen
  und einmal gespeichert. Seine `source_record_id` muss gleich bleiben, auch wenn die Quelle die Seite
  umbenennt.
- **Datum und Cover:** Abgeleitete Hefte haben kein Datum und zeigen das Cover der Hauptauflage mit Hinweis.
- **Cover zusätzlicher Romane:** Erschien ein zusätzlicher Roman zuerst in einer anderen Reihe, nennt
  `first_publication` diese Veröffentlichung, zum Beispiel `Gespenster-Krimi 66`. Das Cover liefert
  `fetch_additional_cover(number, known_source_sha1)` nach denselben Regeln wie `fetch_cover`. Die
  [Bildfreigabe](media-permissions.md) muss auch diese Reihe umfassen. Fehlt das Cover, erhält jede Auflage mit
  dem Roman eine Coverwarnung.

Jede weitere Auflage wird im Adminbereich einzeln geprüft und freigegeben. Probleme mit ihr halten die
Hauptauflage nicht auf. Das Beispielmodul enthält eine zweite Auflage mit Verschiebung, Ersatzroman und
Doppelband sowie eine dritte mit demselben Ersatzroman. Eine echte Serie zeigt
`importer-adapters/src/adapters/john_sinclair/editions.rs`.

#### Regeln belegen

Die Vollständigkeitsprüfung erkennt Lücken und Dubletten, aber keine falsche Zuordnung: Beginnt ein Abschnitt
beim falschen Roman, passen alle Nummern trotzdem. Deshalb braucht jede Auflage Belege, die nicht aus derselben
Quelle wie die Regel stammen. Muster ist [john-sinclair-editions.md](john-sinclair-editions.md).

- Auf Fotos oder eigenen Heften Nummer und Titel ablesen: erster und letzter Band, die Bände vor und nach jeder
  Verschiebung, jede Ausnahme und mindestens fünf vorab zufällig gezogene Bände.
- Gibt es eine unabhängige Titelliste, jede Nummer damit vergleichen.
- Widerspricht ein Beleg der Regel, bleibt die Auflage verborgen, bis die Ursache geklärt ist.

## 3. Deterministische Tests ergänzen

Tests greifen niemals auf das Live-Wiki zu. Antwortdaten liegen unter
`importer-adapters/tests/fixtures/<name>/`; ein lokaler Fixture-Transport oder HTTP-Testserver
liefert sie an den echten Parser. Jede Adapter-Suite muss mindestens abdecken:

- einen vollständigen Erfolgsfall mit allen Referenzrecords,
- wiederholte, identische Ergebnisse für Serie, Liste, Details und Cover,
- fehlende Pflichtfelder einschließlich der Ablehnung durch die generische Validierung,
- HTTP- und Parserfehler,
- Quellhost und Quellidentität,
- quellenspezifische Randfälle des Mappings,
- bei weiteren Auflagen die Zuordnung von Nummer zu Roman am Anfang und Ende jedes Abschnitts, an jeder
  Ausnahme und für jeden zusätzlichen Roman.

Die gemeinsame Vertragsprüfung wird zusätzlich aufgerufen:

```rust
#[tokio::test]
async fn example_passes_shared_contract() {
    let adapter = fixture_backed_example_adapter();
    lilly_importer_core::verify_adapter_contract(&adapter)
        .await
        .unwrap();
}
```

Ein Backend-Integrationstest führt die Referenzrecords außerdem durch Orchestrierung und
MariaDB und prüft einen idempotenten Zweitlauf. Große Quelllisten werden in den
Import-Review-Zeilen in Batches geschrieben; Änderungen daran benötigen einen Test oberhalb
von 1.000 Datensätzen.

## 4. Registrieren und prüfen

Das Modul wird in `importer-adapters/src/adapters/mod.rs` exportiert und genau einmal in
`importer-adapters/src/lib.rs::builtin_registry()` mit `add_module` registriert. Doppelte Namen
werden vom `AdapterRegistry` abgelehnt; die Admin-Liste ist deterministisch sortiert. Änderungen
am Backend sind für einen weiteren eingebauten Adapter nicht nötig. Welche Abhängigkeiten
erlaubt sind und wann `version()` steigt, steht unter
[Modulgrenzen und Versionierung](architecture.md#64-modulgrenzen-und-versionierung).

Vor dem Merge muss außerdem die [Vollständigkeit](#5-vollständigkeit-nachweisen) nachgewiesen sein:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

Für Datenbanktests muss `DATABASE_URL` auf eine eigene Testdatenbank zeigen. Danach wird der
neue Adapter bei deaktiviertem Scheduler manuell importiert, fachlich geprüft, ein zweites Mal
unverändert ausgeführt und erst anschließend über `IMPORT_SCHEDULED_ADAPTERS` für geplante
Läufe freigeschaltet. Ist die Variable leer, laufen alle registrierten Adapter nach Zeitplan.

## 5. Vollständigkeit nachweisen

### Prüfung ausführen

Der Befehl liest die echte Quelle und benötigt weder Datenbank noch laufendes LILLY. `<adapter>` ist
der registrierte Name:

```bash
cargo run --locked --release -p lilly-importer -- audit <adapter>
```

Er schreibt zwei Dateien nach `docs/import-audits/`: `<slug>.json` für die Tests und `<slug>.md` zum
Lesen. Exitcode 0 bedeutet bestanden, 1 nicht bestanden, 2 Abbruch, zum Beispiel weil das Wiki nicht
antwortet. Wegen der Abfragepausen dauert es je Heft mindestens eine halbe Sekunde.

Der Bericht nennt Quellseite, Abrufzeit, Serie, Publikationslinie, Zählweise, Startheft, Status,
Zahl der erschienenen Hefte, neuestes Heft, angekündigte Hefte und alle Befunde. Zu jeder weiteren Auflage
stehen dort zusätzlich Merkmal, Quellseite, Zahl der Hefte, ihre Regeln und eigene Befunde.

### Kriterien

| Befund | Bedeutung | Wirkung |
| --- | --- | --- |
| `gap` | Eine Nummer zwischen Startheft und neuestem Heft fehlt, die Quelle nennt mehr Hefte als sie auflistet, oder sie listet kein erschienenes Heft. | blockiert; bei einer laufenden Serie nach dem neuesten Heft nur Warnung |
| `duplicate` | Eine Nummer steht doppelt in der Liste, oder zwei Nummern teilen sich eine Quellseite. | blockiert |
| `malformed_value` | Nummer, Titel, Autoren, Datum oder Herkunft sind unbrauchbar, oder ein Heft mit künftigem Datum liegt vor bereits erschienenen. | blockiert |
| `missing_date` | Ein erschienenes Heft hat kein Datum. | blockiert; bei den Startserien nur Hinweis |
| `unsupported_structure` | Hefte liegen vor dem Startheft, oder ein Datum springt mehr als ein Jahr zurück. Das deutet auf einen Neustart oder Nachdruck hin. | vor dem Startheft blockierend, sonst Warnung |
| `outdated` | Das neueste Heft einer laufenden Serie ist älter als 90 Tage. | Warnung |

Bei einer weiteren Auflage blockiert jeder Befund, aber nur ihre eigene Freigabe:

| Befund | Bedeutung |
| --- | --- |
| `gap` | Eine Nummer zwischen 1 und der letzten fehlt, ein Heft hat keinen Roman, oder die Auflage ist leer. |
| `duplicate` | Eine Nummer ist mehrfach beschrieben, oder ein Roman kommt in der Auflage zweimal vor. |
| `unknown_novel` | Ein Roman fehlt in der Hauptauflage, oder sein Datensatz ist nicht abrufbar oder unbrauchbar. |
| `missing_source` | Eine Ausnahme nennt keinen Beleg. |
| `unsupported_structure` | Eine Ausnahme passt zu keinem Heft ihres Abschnitts, oder ein Abschnitt geht nicht in ganzen Heften auf. |

- Eine belegte Lücke gehört mit Begründung in `explained_gaps`. „Fehlt im Wiki“ ist keine Begründung;
  dann fehlt das Heft in der Quelle, und die Serie wartet.
- Angekündigte Hefte stehen gesondert im Bericht und zählen nicht als erschienen.
- Fehlende Cover machen eine Serie nicht unvollständig.
- Warnungen beurteilt eine Person. Das Ergebnis gehört in den Pull Request.

### Was die Prüfung erzwingt

- Der Test `every_adapter_has_a_passed_audit` in `importer-adapters` verlangt für jeden registrierten
  Adapter einen bestandenen Bericht, der zu Quelle, Publikationslinie und weiteren Auflagen passt. Ohne ihn
  scheitert die CI.
- Jeder Import prüft die Quelle erneut und speichert die Befunde in der Phase `completeness`.
  Blockierende Befunde verhindern die Freigabe einer neuen Serie; sie bleibt für Nutzer unsichtbar.
- Bei einer bereits freigegebenen Serie oder Auflage erscheinen offene Befunde für Admins unter
  `/admin/warnings`. Sie bleibt sichtbar, und es werden keine Daten gelöscht.

### Wann neu geprüft wird

Vor jedem Feature-Release, nach einer erkennbaren Änderung der Quellstruktur und nach jeder Änderung an
Feldzuordnung, Publikationslinie oder weiteren Auflagen. Den Befehl für jede Serie ausführen und beide Dateien einchecken.
Besteht eine bereits unterstützte Serie nicht mehr, wird der Bericht nicht von Hand geändert: Ursache in
der Quelle oder im Adapter klären und dort beheben.

## 6. Adapter entfernen oder abschalten

- **Nur den Zeitplan abschalten:** den Namen aus `IMPORT_SCHEDULED_ADAPTERS` streichen. Manuelle
  Importe bleiben möglich.
- **Modul entfernen:** Registrierung, Modul und Bericht unter `docs/import-audits/` löschen. Die Serie und alle Sammlungen bleiben
  erhalten, nur neue Importe dieser Serie sind nicht mehr möglich. Ein noch eingeplanter Name
  wird protokolliert und übersprungen.
