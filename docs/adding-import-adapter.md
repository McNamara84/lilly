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

Ein Adapter importiert genau eine Publikationslinie, also eine Heftfolge mit einer Zählung.
Neustarts, Ableger und Nachdrucke sind eigene Linien mit eigenem Adapter und eigener Serie. Ohne
Angabe gilt `PublicationLine::REGULAR`: reguläre Heftserie, Erstauflage, fortlaufend ab Heft 1. Bei
Abweichungen beschreibt `publication_line()` die Linie:

```rust
fn publication_line(&self) -> PublicationLine {
    PublicationLine {
        name: "Zweite Auflage",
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

## 3. Deterministische Tests ergänzen

Tests greifen niemals auf das Live-Wiki zu. Antwortdaten liegen unter
`importer-adapters/tests/fixtures/<name>/`; ein lokaler Fixture-Transport oder HTTP-Testserver
liefert sie an den echten Parser. Jede Adapter-Suite muss mindestens abdecken:

- einen vollständigen Erfolgsfall mit allen Referenzrecords,
- wiederholte, identische Ergebnisse für Serie, Liste, Details und Cover,
- fehlende Pflichtfelder einschließlich der Ablehnung durch die generische Validierung,
- HTTP- und Parserfehler,
- Quellhost und Quellidentität,
- quellenspezifische Randfälle des Mappings.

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
Zahl der erschienenen Hefte, neuestes Heft, angekündigte Hefte und alle Befunde.

### Kriterien

| Befund | Bedeutung | Wirkung |
| --- | --- | --- |
| `gap` | Eine Nummer zwischen Startheft und neuestem Heft fehlt, die Quelle nennt mehr Hefte als sie auflistet, oder sie listet kein erschienenes Heft. | blockiert; bei einer laufenden Serie nach dem neuesten Heft nur Warnung |
| `duplicate` | Eine Nummer steht doppelt in der Liste, oder zwei Nummern teilen sich eine Quellseite. | blockiert |
| `malformed_value` | Nummer, Titel, Autoren, Datum oder Herkunft sind unbrauchbar, oder ein Heft mit künftigem Datum liegt vor bereits erschienenen. | blockiert |
| `missing_date` | Ein erschienenes Heft hat kein Datum. | blockiert; bei den Startserien nur Hinweis |
| `unsupported_structure` | Hefte liegen vor dem Startheft, oder ein Datum springt mehr als ein Jahr zurück. Das deutet auf einen Neustart oder Nachdruck hin. | vor dem Startheft blockierend, sonst Warnung |
| `outdated` | Das neueste Heft einer laufenden Serie ist älter als 90 Tage. | Warnung |

- Eine belegte Lücke gehört mit Begründung in `explained_gaps`. „Fehlt im Wiki“ ist keine Begründung;
  dann fehlt das Heft in der Quelle, und die Serie wartet.
- Angekündigte Hefte stehen gesondert im Bericht und zählen nicht als erschienen.
- Fehlende Cover machen eine Serie nicht unvollständig.
- Warnungen beurteilt eine Person. Das Ergebnis gehört in den Pull Request.

### Was die Prüfung erzwingt

- Der Test `every_adapter_has_a_passed_audit` in `importer-adapters` verlangt für jeden registrierten
  Adapter einen bestandenen Bericht, der zu Quelle und Publikationslinie passt. Ohne ihn scheitert die
  CI.
- Jeder Import prüft die Quelle erneut und speichert die Befunde in der Phase `completeness`.
  Blockierende Befunde verhindern die Freigabe einer neuen Serie; sie bleibt für Nutzer unsichtbar.
- Bei einer bereits freigegebenen Serie erscheinen offene Befunde für Admins unter `/admin/warnings`.
  Die Serie bleibt sichtbar, und es werden keine Daten gelöscht.

### Wann neu geprüft wird

Vor jedem Feature-Release, nach einer erkennbaren Änderung der Quellstruktur und nach jeder Änderung an
Feldzuordnung oder Publikationslinie. Den Befehl für jede Serie ausführen und beide Dateien einchecken.
Besteht eine bereits unterstützte Serie nicht mehr, wird der Bericht nicht von Hand geändert: Ursache in
der Quelle oder im Adapter klären und dort beheben.

## 6. Adapter entfernen oder abschalten

- **Nur den Zeitplan abschalten:** den Namen aus `IMPORT_SCHEDULED_ADAPTERS` streichen. Manuelle
  Importe bleiben möglich.
- **Modul entfernen:** Registrierung, Modul und Bericht unter `docs/import-audits/` löschen. Die Serie und alle Sammlungen bleiben
  erhalten, nur neue Importe dieser Serie sind nicht mehr möglich. Ein noch eingeplanter Name
  wird protokolliert und übersprungen.
