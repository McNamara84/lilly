# Neuen Import-Adapter hinzufügen

Quellenspezifischer Code liegt ausschließlich im Crate `importer-adapters`. Das Crate
`importer-core` definiert nur den stabilen Vertrag, Datentypen, Normalisierung und die
wiederverwendbare Vertragsprüfung. Das Backend kennt konkrete Adapter nur über
`lilly_importer_adapters::builtin_registry()`.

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
importiert, Cover nicht. Freigaben und das Vorgehen für ein Serienlogo stehen in
[media-permissions.md](media-permissions.md). Für Bastei-Serien liefert
`series_media::BASTEI_LUEBBE` den einheitlichen Verlagsnamen.

Der Cover-Abruf löst zuerst die technische Dateiidentität auf. Nur eine erfolgreiche,
eindeutige Quellantwort ohne kanonischen Kandidaten liefert `CoverFetchResult::Missing`; bei
passender `known_source_sha1` folgt `CoverFetchResult::Unchanged`, andernfalls `Downloaded`
mit Bilddaten und Identität. Mehrdeutige Antworten und alle Abruffehler müssen als
`AdapterError` zurückgegeben werden, damit die Orchestrierung ein vorhandenes Cover behält.
So kann sie Altbestände korrigieren, ohne unveränderte Bilddateien erneut zu laden.

Pflichtfelder eines Hefts sind positive Heftnummer, Titel, mindestens ein Autor
und vollständige Provenienz. Das Erscheinungsdatum ist optional: fehlende oder ausdrücklich
unbekannte Angaben bleiben `None`, vorhandene vollständige Angaben müssen gültig sein.
Ein späterer Vollscan ergänzt das Datum bei unveränderter Heft-ID. Adapter liefern Transportfehler als
`AdapterError::Network`, nicht gefundene Datensätze als `NotFound` und eine Antwort, die sich
gar nicht als Heft interpretieren lässt, als `Parse`. Ausdrücklich temporäre Quellenausfälle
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

Vor dem Merge:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

Für Datenbanktests muss `DATABASE_URL` auf eine eigene Testdatenbank zeigen. Danach wird der
neue Adapter bei deaktiviertem Scheduler manuell importiert, fachlich geprüft, ein zweites Mal
unverändert ausgeführt und erst anschließend über `IMPORT_SCHEDULED_ADAPTERS` für geplante
Läufe freigeschaltet. Ist die Variable leer, laufen alle registrierten Adapter nach Zeitplan.

## 5. Adapter entfernen oder abschalten

- **Nur den Zeitplan abschalten:** den Namen aus `IMPORT_SCHEDULED_ADAPTERS` streichen. Manuelle
  Importe bleiben möglich.
- **Modul entfernen:** Registrierung und Modul löschen. Die Serie und alle Sammlungen bleiben
  erhalten, nur neue Importe dieser Serie sind nicht mehr möglich. Ein noch eingeplanter Name
  wird protokolliert und übersprungen.
