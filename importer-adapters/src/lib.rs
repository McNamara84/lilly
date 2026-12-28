//! Built-in source adapters for LILLY.
//!
//! The generic importer contract lives in `lilly-importer-core`; this crate is
//! the only composition root that knows the concrete wiki implementations.

pub mod adapters;
mod cover_image;
mod http;
mod publication_date;
mod series_media;

use lilly_importer_core::{AdapterError, AdapterRegistry, WikiAdapter};

pub use series_media::{LogoBackdrop, SERIES_LOGOS, SeriesLogo, series_logo};

/// Construct the production registry with every built-in source adapter.
///
/// Each module is added on its own: one that cannot be created is logged and left
/// out, so it never affects the other series.
#[must_use]
pub fn builtin_registry() -> AdapterRegistry {
    let mut registry = AdapterRegistry::new();
    add_module(&mut registry, adapters::maddrax::MaddraxAdapter::new());
    add_module(
        &mut registry,
        adapters::john_sinclair::JohnSinclairAdapter::new(),
    );
    registry
}

/// Construct the production registry plus the network-free example module.
///
/// Only the browser test environment uses it.
#[must_use]
pub fn registry_with_example() -> AdapterRegistry {
    let mut registry = builtin_registry();
    add_module(&mut registry, Ok(adapters::example::ExampleAdapter));
    registry
}

fn add_module<A: WikiAdapter + 'static>(
    registry: &mut AdapterRegistry,
    module: Result<A, AdapterError>,
) {
    if let Err(error) = module.and_then(|adapter| registry.register(Box::new(adapter))) {
        tracing::error!(
            module = std::any::type_name::<A>(),
            %error,
            "Import module is unavailable; all other series keep working"
        );
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;
    use std::time::Duration;

    use lilly_importer_core::{
        AdapterError, AdapterRegistry, AuditedEdition, CompletenessReport, CoverFetchResult,
        FindingSeverity, WikiAdapter, normalize_and_validate_issue, verify_adapter_contract,
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::task::JoinHandle;

    use super::adapters::example::ExampleAdapter;
    use super::adapters::john_sinclair::JohnSinclairAdapter;
    use super::adapters::maddrax::MaddraxAdapter;

    #[derive(Clone, Copy)]
    enum FixtureSource {
        Maddrax,
        JohnSinclair,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum FixtureMode {
        Valid,
        InvalidMandatoryFields,
        InvalidJson,
        MissingPage,
        MediaWikiCoverError,
        TruncatedBody,
        ServerError,
        Slow,
    }

    async fn spawn_fixture_server(
        source: FixtureSource,
        mode: FixtureMode,
    ) -> (String, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let mut request = vec![0_u8; 16 * 1024];
                let Ok(length) = stream.read(&mut request).await else {
                    continue;
                };
                let request = String::from_utf8_lossy(&request[..length]);
                let request_line = request.lines().next().unwrap_or_default();
                if mode == FixtureMode::Slow {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                let (status, body) = if mode == FixtureMode::ServerError {
                    ("503 Service Unavailable", "service unavailable".to_string())
                } else if mode == FixtureMode::InvalidJson {
                    ("200 OK", "this is not JSON".to_string())
                } else {
                    let body = match source {
                        FixtureSource::Maddrax => maddrax_response(request_line, mode),
                        FixtureSource::JohnSinclair => john_sinclair_response(request_line, mode),
                    };
                    ("200 OK", body)
                };
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    if mode == FixtureMode::TruncatedBody {
                        body.len() + 64
                    } else {
                        body.len()
                    }
                );
                let _ = stream.write_all(response.as_bytes()).await;
            }
        });
        (format!("http://{address}"), server)
    }

    fn maddrax_response(request: &str, mode: FixtureMode) -> String {
        if request.contains("page=Zyklen") {
            return serde_json::json!({
                "parse": { "wikitext": { "*": "" } }
            })
            .to_string();
        }
        if request.contains("generator=images") {
            if mode == FixtureMode::MediaWikiCoverError {
                return serde_json::json!({
                    "error": {
                        "code": "badvalue",
                        "info": "Invalid cover query"
                    }
                })
                .to_string();
            }
            return serde_json::json!({ "query": { "pages": [] } }).to_string();
        }
        if request.contains("action=query") {
            let issue_pattern = regex::Regex::new(r"Quelle%3AMX(\d+)").unwrap();
            let requested_numbers = issue_pattern
                .captures_iter(request)
                .filter_map(|capture| capture[1].parse::<u32>().ok());
            let redirects = requested_numbers
                .filter(|number| {
                    if mode == FixtureMode::Valid {
                        *number <= 555
                    } else {
                        *number == 1
                    }
                })
                .map(|number| serde_json::json!({ "from": format!("Quelle:MX{number}") }))
                .collect::<Vec<_>>();
            return serde_json::json!({ "query": { "redirects": redirects } }).to_string();
        }

        let number = [1_u32, 409, 555]
            .into_iter()
            .find(|number| request.contains(&format!("Quelle%3AMX{number}")))
            .unwrap_or(1);
        if request.contains("prop=text") {
            return serde_json::json!({
                "parse": { "text": { "*": "<p>Kein Cover im Fixture</p>" } }
            })
            .to_string();
        }
        let (title, fixture) = match number {
            409 => (
                "Falsche Götter",
                include_str!("../tests/fixtures/maddrax/mx0409.wiki"),
            ),
            555 => (
                "Das Echo des Wandlers",
                include_str!("../tests/fixtures/maddrax/mx0555.wiki"),
            ),
            _ => (
                "Der Gott aus dem Eis",
                include_str!("../tests/fixtures/maddrax/mx0001.wiki"),
            ),
        };
        let wikitext = if mode == FixtureMode::InvalidMandatoryFields {
            format!("{{{{Roman Zyklus 01\n|Titel = {title}\n}}}}")
        } else {
            fixture.to_string()
        };
        serde_json::json!({
            "parse": { "title": title, "wikitext": { "*": wikitext } }
        })
        .to_string()
    }

    fn john_sinclair_response(request: &str, mode: FixtureMode) -> String {
        if request.contains("action=query") {
            if mode == FixtureMode::MediaWikiCoverError {
                return serde_json::json!({
                    "error": {
                        "code": "badvalue",
                        "info": "Invalid cover query"
                    }
                })
                .to_string();
            }
            return serde_json::json!({ "query": { "pages": [] } }).to_string();
        }
        if mode == FixtureMode::MissingPage {
            return serde_json::json!({
                "error": { "code": "missingtitle", "info": "The page does not exist." }
            })
            .to_string();
        }
        if request.contains("page=JS-Ersatz-Romane") {
            return serde_json::json!({ "parse": {
                "title": "JS-Ersatz-Romane",
                "wikitext": {
                    "*": include_str!("../tests/fixtures/john_sinclair/replacement-novels.wiki")
                }
            } })
            .to_string();
        }
        // The fifty novels from the series "Gespenster-Krimi" differ in the requested title only.
        if let Some((_, page)) = request.split_once("page=GK%20") {
            let page = page.split(['&', ' ']).next().unwrap_or_default();
            return serde_json::json!({ "parse": {
                "title": format!("GK {}", urlencoding::decode(page).unwrap()),
                "wikitext": { "*": include_str!("../tests/fixtures/john_sinclair/gk066.wiki") }
            } })
            .to_string();
        }
        if request.contains("page=JS_Romanhefte") {
            let overview = if mode == FixtureMode::InvalidMandatoryFields {
                "| 1 || [[JS 0001 - Im Nachtclub der Vampire|Im Nachtclub der Vampire]] || || || ||"
            } else {
                include_str!("../tests/fixtures/john_sinclair/reference-overview.wiki")
            };
            return serde_json::json!({
                "parse": { "wikitext": { "*": overview } }
            })
            .to_string();
        }
        let fixture = if mode == FixtureMode::InvalidMandatoryFields {
            "| Besonderes || Pflichtfelder fehlen"
        } else if request.contains("JS%201000") {
            include_str!("../tests/fixtures/john_sinclair/js1000.wiki")
        } else if request.contains("JS%202303") {
            include_str!("../tests/fixtures/john_sinclair/js2303.wiki")
        } else {
            include_str!("../tests/fixtures/john_sinclair/js0001.wiki")
        };
        serde_json::json!({
            "parse": { "wikitext": { "*": fixture } }
        })
        .to_string()
    }

    #[test]
    fn built_in_registry_is_complete_and_deterministic() {
        assert_eq!(
            names(&super::builtin_registry()),
            ["john-sinclair", "maddrax"]
        );
        assert_eq!(
            names(&super::registry_with_example()),
            ["e2e-fixture", "john-sinclair", "maddrax"]
        );
    }

    fn names(registry: &AdapterRegistry) -> Vec<&str> {
        registry
            .list()
            .into_iter()
            .map(|(name, _, _, _)| name)
            .collect()
    }

    /// No series without a passed audit of its source (DI-012). `lilly-importer audit <adapter>`
    /// writes the reports; `docs/adding-import-adapter.md` explains when to repeat it.
    #[test]
    fn every_adapter_has_a_passed_audit() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/import-audits");
        let read = |file: &str| {
            let path = directory.join(file);
            std::fs::read_to_string(&path)
                .unwrap_or_else(|error| panic!("Run the audit for {}: {error}", path.display()))
                .replace("\r\n", "\n")
        };
        let registry = super::builtin_registry();
        let mut expected_files = BTreeSet::new();
        for name in names(&registry) {
            let adapter = registry.get(name).unwrap();
            let descriptor = adapter.source_descriptor();
            let line = adapter.publication_line();
            let slug = descriptor.series_slug;
            let report: CompletenessReport =
                serde_json::from_str(&read(&format!("{slug}.json"))).unwrap();

            assert!(report.passed, "{name}: {:?}", report.findings);
            assert!(
                report
                    .findings
                    .iter()
                    .all(|finding| finding.severity != FindingSeverity::Blocking),
                "{name}"
            );
            assert!(report.published_issues > 0, "{name}");
            // A changed source or publication line needs a new audit.
            assert_eq!(report.source_key, descriptor.source_key);
            assert_eq!(report.source_record_id, descriptor.series_record_id);
            assert_eq!(report.source_url, descriptor.series_url);
            assert_eq!(report.series_slug, slug);
            assert_eq!(report.publication_line, line.name);
            assert_eq!(report.numbering, line.numbering);
            assert_eq!(report.first_issue, line.first_issue);
            assert_eq!(
                report
                    .explained_gaps
                    .iter()
                    .map(|gap| (gap.first, gap.last, gap.reason.as_str()))
                    .collect::<Vec<_>>(),
                line.explained_gaps
                    .iter()
                    .map(|gap| (gap.first, gap.last, gap.reason))
                    .collect::<Vec<_>>()
            );
            assert_eq!(
                report.editions,
                adapter
                    .editions()
                    .iter()
                    .map(|plan| AuditedEdition::new(plan, Vec::new()))
                    .collect::<Vec<_>>(),
                "{name}: changed editions need a new audit"
            );
            assert_eq!(
                read(&format!("{slug}.md")),
                report.to_markdown(),
                "{name}: both reports must come from the same audit"
            );
            expected_files.extend([format!("{slug}.json"), format!("{slug}.md")]);
        }
        let files = std::fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect::<BTreeSet<_>>();
        assert_eq!(files, expected_files, "reports without an adapter");
    }

    #[test]
    fn an_unavailable_module_does_not_affect_the_others() {
        let mut registry = AdapterRegistry::new();
        super::add_module::<MaddraxAdapter>(
            &mut registry,
            Err(AdapterError::Other("no HTTP client".to_string())),
        );
        super::add_module(&mut registry, Ok(ExampleAdapter));
        super::add_module(&mut registry, Ok(ExampleAdapter));

        assert_eq!(names(&registry), ["e2e-fixture"]);
    }

    #[tokio::test]
    async fn maddrax_passes_the_shared_fixture_contract() {
        let (base_url, server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::Valid).await;
        let adapter = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(base_url);

        verify_adapter_contract(&adapter).await.unwrap();
        server.abort();
    }

    #[tokio::test]
    async fn john_sinclair_passes_the_shared_fixture_contract() {
        let (base_url, server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::Valid).await;
        let adapter = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(base_url);

        verify_adapter_contract(&adapter).await.unwrap();
        server.abort();
    }

    #[tokio::test]
    async fn john_sinclair_reads_the_novels_of_further_editions() {
        let (base_url, server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::Valid).await;
        let adapter = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(base_url);

        for (number, title) in [
            (1, "Die Nacht des Hexers"),
            (12, "Die teuflischen Schädel"),
            (18, "Horrorfest am Galgenhügel"),
            (50, "Die Rache des Kreuzritters"),
            (58, "Das Drachenpaar"),
        ] {
            let novel = adapter.fetch_additional_novel(number).await.unwrap();
            assert_eq!(novel.title, title);
            assert_eq!(novel.authors, ["Jason Dark"]);
        }
        assert!(matches!(
            adapter.fetch_additional_novel(51).await,
            Err(AdapterError::NotFound(_))
        ));
        server.abort();
    }

    #[tokio::test]
    async fn john_sinclair_reports_why_a_novel_of_further_editions_is_missing() {
        for (mode, is_expected) in [
            (
                FixtureMode::ServerError,
                (|error| matches!(error, AdapterError::Network(_))) as fn(&AdapterError) -> bool,
            ),
            (
                FixtureMode::MissingPage,
                |error| matches!(error, AdapterError::Parse(message) if message.contains("missingtitle")),
            ),
            (FixtureMode::InvalidJson, |error| {
                matches!(error, AdapterError::Parse(_))
            }),
        ] {
            let (base_url, server) = spawn_fixture_server(FixtureSource::JohnSinclair, mode).await;
            let adapter = JohnSinclairAdapter::new()
                .unwrap()
                .with_delay(Duration::ZERO)
                .with_request_base_url(base_url);
            for number in [12, 58] {
                let error = adapter.fetch_additional_novel(number).await.unwrap_err();
                assert!(is_expected(&error), "{number}: {error}");
            }
            server.abort();
        }
    }

    #[tokio::test]
    async fn every_adapter_surfaces_http_failures_as_network_errors() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::ServerError).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);
        assert!(matches!(
            maddrax.fetch_issue_list().await,
            Err(AdapterError::Network(_))
        ));
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::ServerError).await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        assert!(matches!(
            sinclair.fetch_issue_list().await,
            Err(AdapterError::Network(_))
        ));
        sinclair_server.abort();
    }

    #[tokio::test]
    async fn every_adapter_maps_timeouts_to_network_errors() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::Slow).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url)
            .with_request_timeout(Duration::from_millis(10))
            .unwrap();
        assert!(matches!(
            maddrax.fetch_issue_list().await,
            Err(AdapterError::Network(error)) if error.is_timeout()
        ));
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::Slow).await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url)
            .with_request_timeout(Duration::from_millis(10))
            .unwrap();
        assert!(matches!(
            sinclair.fetch_issue_list().await,
            Err(AdapterError::Network(error)) if error.is_timeout()
        ));
        sinclair_server.abort();
    }

    #[tokio::test]
    async fn every_adapter_maps_invalid_json_to_parse_errors() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::InvalidJson).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);
        assert!(matches!(
            maddrax.fetch_issue_list().await,
            Err(AdapterError::Parse(message)) if message.contains("Invalid JSON response")
        ));
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::InvalidJson).await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        assert!(matches!(
            sinclair.fetch_issue_list().await,
            Err(AdapterError::Parse(message)) if message.contains("Invalid JSON response")
        ));
        sinclair_server.abort();
    }

    #[tokio::test]
    async fn every_adapter_rejects_mediawiki_cover_errors_in_successful_http_responses() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::MediaWikiCoverError).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);
        assert!(matches!(
            maddrax.fetch_cover(5, None).await,
            Err(AdapterError::Parse(message))
                if message == "MediaWiki API error 'badvalue': Invalid cover query"
        ));
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) = spawn_fixture_server(
            FixtureSource::JohnSinclair,
            FixtureMode::MediaWikiCoverError,
        )
        .await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        sinclair.fetch_issue_list().await.unwrap();
        assert!(matches!(
            sinclair.fetch_cover(1, None).await,
            Err(AdapterError::Parse(message))
                if message == "MediaWiki API error 'badvalue': Invalid cover query"
        ));
        sinclair_server.abort();
    }

    /// Serves one canonical cover candidate per source and the image it points to.
    async fn spawn_cover_server(file_title: &'static str) -> (String, JoinHandle<()>) {
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 3)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let png = png.into_inner();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let server_url = base_url.clone();
        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut request = vec![0_u8; 16 * 1024];
                let length = stream.read(&mut request).await.unwrap_or_default();
                let request = String::from_utf8_lossy(&request[..length]).into_owned();
                let request_line = request.lines().next().unwrap_or_default();
                let body = if request_line.contains("/cover.png") {
                    png.clone()
                } else if request_line.contains("page=JS_Romanhefte") {
                    john_sinclair_response(request_line, FixtureMode::Valid).into_bytes()
                } else {
                    serde_json::json!({ "query": { "pages": [{
                        "title": file_title,
                        "imageinfo": [{
                            "url": format!("{server_url}/cover.png"),
                            "sha1": "0123456789abcdef0123456789abcdef01234567",
                            "timestamp": "2026-08-14T12:00:00Z"
                        }]
                    }] } })
                    .to_string()
                    .into_bytes()
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes()).await;
                let _ = stream.write_all(&body).await;
            }
        });
        (base_url, server)
    }

    #[tokio::test]
    async fn every_adapter_imports_the_issue_specific_cover_without_licence_metadata() {
        let (maddrax_url, maddrax_server) = spawn_cover_server("Datei:001tibi.jpg").await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);

        let (sinclair_url, sinclair_server) = spawn_cover_server("Datei:JS0001.jpg").await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        sinclair.fetch_issue_list().await.unwrap();

        let adapters: [&dyn WikiAdapter; 2] = [&maddrax, &sinclair];
        for adapter in adapters {
            assert!(adapter.covers_permitted());
            let cover = adapter.fetch_cover(1, None).await.unwrap();
            let CoverFetchResult::Downloaded { data, identity } = cover else {
                panic!("{} must download its cover, got {cover:?}", adapter.name());
            };
            assert_eq!(data.content_type, "image/png");
            assert_eq!(
                adapter
                    .fetch_cover(1, Some(&identity.source_sha1))
                    .await
                    .unwrap(),
                CoverFetchResult::Unchanged(identity)
            );
        }
        maddrax_server.abort();
        sinclair_server.abort();
    }

    #[tokio::test]
    async fn john_sinclair_finds_the_cover_of_the_gespenster_krimi() {
        let (base_url, server) = spawn_cover_server("Datei:GK 066.jpg").await;
        let adapter = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(base_url);

        let cover = adapter.fetch_additional_cover(12, None).await.unwrap();
        let CoverFetchResult::Downloaded { identity, .. } = cover else {
            panic!("the cover must be downloaded, got {cover:?}");
        };
        assert_eq!(
            adapter
                .fetch_additional_cover(12, Some(&identity.source_sha1))
                .await
                .unwrap(),
            CoverFetchResult::Unchanged(identity)
        );
        // The page of another novel does not contain this image.
        assert_eq!(
            adapter.fetch_additional_cover(13, None).await.unwrap(),
            CoverFetchResult::Missing
        );
        for number in [51, 58] {
            assert!(matches!(
                adapter.fetch_additional_cover(number, None).await,
                Err(AdapterError::NotFound(_))
            ));
        }
        server.abort();
    }

    #[tokio::test]
    async fn every_adapter_preserves_body_read_failures_as_network_errors() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::TruncatedBody).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);
        let maddrax_error = maddrax.fetch_issue_list().await.unwrap_err();
        assert!(
            matches!(maddrax_error, AdapterError::Network(_)),
            "expected a retryable network error, got {maddrax_error:?}"
        );
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) =
            spawn_fixture_server(FixtureSource::JohnSinclair, FixtureMode::TruncatedBody).await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        let sinclair_error = sinclair.fetch_issue_list().await.unwrap_err();
        assert!(
            matches!(sinclair_error, AdapterError::Network(_)),
            "expected a retryable network error, got {sinclair_error:?}"
        );
        sinclair_server.abort();
    }

    #[tokio::test]
    async fn generic_validation_rejects_missing_mandatory_fields_from_every_adapter() {
        let (maddrax_url, maddrax_server) =
            spawn_fixture_server(FixtureSource::Maddrax, FixtureMode::InvalidMandatoryFields).await;
        let maddrax = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(maddrax_url);
        let _ = maddrax.fetch_issue_list().await.unwrap();
        let issue = maddrax.fetch_issue_details(1).await.unwrap();
        assert!(normalize_and_validate_issue(maddrax.source_descriptor(), 1, issue).is_err());
        maddrax_server.abort();

        let (sinclair_url, sinclair_server) = spawn_fixture_server(
            FixtureSource::JohnSinclair,
            FixtureMode::InvalidMandatoryFields,
        )
        .await;
        let sinclair = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(sinclair_url);
        let _ = sinclair.fetch_issue_list().await.unwrap();
        let issue = sinclair.fetch_issue_details(1).await.unwrap();
        assert!(normalize_and_validate_issue(sinclair.source_descriptor(), 1, issue).is_err());
        sinclair_server.abort();
    }
}
