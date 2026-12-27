use async_trait::async_trait;
use reqwest::Client;
use std::time::Duration;

use crate::cover_image::{CoverReference, cover_reference_from_page, download_cover_image};
use crate::http::{parse_json, validate_mediawiki_response};
use crate::series_media::BASTEI_LUEBBE;
use lilly_importer_core::{
    AdapterError, CoverFetchResult, IssueData, PublicationLine, SeriesData, SeriesStatus,
    SourceDescriptor, SourceReference, WikiAdapter,
};

const MADDRAXIKON_BASE: &str = "https://de.maddraxikon.com";
const SOURCE_DESCRIPTOR: SourceDescriptor = SourceDescriptor {
    source_key: "maddraxikon",
    display_name: "Maddraxikon",
    allowed_host: "de.maddraxikon.com",
    series_name: "Maddrax – Die dunkle Zukunft der Erde",
    series_slug: "maddrax",
    series_record_id: "Hauptseite",
    series_url: "https://de.maddraxikon.com/wiki/Hauptseite",
};
const DEFAULT_DELAY_MS: u64 = 500;
/// `MediaWiki` API allows up to 50 titles per query request
const BATCH_SIZE: u32 = 50;
/// Stop scanning after this many consecutive missing issue numbers.
/// Must be >= `BATCH_SIZE` since gap detection has batch-level resolution.
const MAX_CONSECUTIVE_MISSING: u32 = BATCH_SIZE;

pub struct MaddraxAdapter {
    client: Client,
    request_base_url: String,
    pub(crate) delay: Duration,
    cycle_names: tokio::sync::RwLock<std::collections::HashMap<u32, String>>,
}

impl MaddraxAdapter {
    /// Creates a new `MaddraxAdapter`.
    ///
    /// # Errors
    ///
    /// Returns `AdapterError::Other` if the HTTP client cannot be built.
    pub fn new() -> Result<Self, AdapterError> {
        Ok(Self {
            client: Self::build_client(Duration::from_secs(30))?,
            request_base_url: MADDRAXIKON_BASE.to_string(),
            delay: Duration::from_millis(DEFAULT_DELAY_MS),
            cycle_names: tokio::sync::RwLock::new(std::collections::HashMap::new()),
        })
    }

    fn build_client(timeout: Duration) -> Result<Client, AdapterError> {
        Ok(Client::builder()
            .user_agent("LILLY-Importer/0.9 (Heftroman-Collection-Manager)")
            .timeout(timeout)
            .build()?)
    }

    #[must_use]
    pub fn with_delay(mut self, delay: Duration) -> Self {
        self.delay = delay;
        self
    }

    /// Override only the HTTP request origin, primarily for deterministic tests.
    /// Returned provenance always remains bound to the authoritative descriptor.
    #[doc(hidden)]
    #[must_use]
    pub fn with_request_base_url(mut self, request_base_url: impl Into<String>) -> Self {
        self.request_base_url = request_base_url.into().trim_end_matches('/').to_string();
        self
    }

    /// Override the request timeout for deterministic transport tests.
    #[doc(hidden)]
    pub fn with_request_timeout(mut self, timeout: Duration) -> Result<Self, AdapterError> {
        self.client = Self::build_client(timeout)?;
        Ok(self)
    }

    async fn rate_limit(&self) {
        tokio::time::sleep(self.delay).await;
    }

    /// Probe `Quelle:MX{start}..Quelle:MX{start+BATCH_SIZE-1}` via `MediaWiki` Query API.
    /// Returns the set of issue numbers that have valid redirects.
    async fn probe_issue_batch(&self, start: u32, end: u32) -> Result<Vec<u32>, AdapterError> {
        let titles: Vec<String> = (start..=end).map(|n| format!("Quelle:MX{n}")).collect();
        let titles_param = titles.join("|");

        let url = format!(
            "{}/api.php?action=query&titles={}&redirects=1&format=json",
            self.request_base_url,
            urlencoding::encode(&titles_param)
        );

        let response = self.client.get(&url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;

        let mut found = Vec::new();

        // Each redirect entry means the Quelle:MX{n} page exists
        if let Some(redirects) = json["query"]["redirects"].as_array() {
            for redirect in redirects {
                if let Some(from) = redirect["from"].as_str()
                    && let Some(num_str) = from.strip_prefix("Quelle:MX")
                    && let Ok(num) = num_str.parse::<u32>()
                {
                    found.push(num);
                }
            }
        }

        found.sort_unstable();
        Ok(found)
    }

    /// Fetch cycle name mapping from the Zyklen page on `Maddraxikon`.
    /// Returns a map of cycle number → cycle name (e.g. 5 → "Daa'muren").
    async fn fetch_cycle_names(
        &self,
    ) -> Result<std::collections::HashMap<u32, String>, AdapterError> {
        self.rate_limit().await;

        let url = format!(
            "{}/api.php?action=parse&page=Zyklen&prop=wikitext&format=json",
            self.request_base_url
        );
        let response = self.client.get(&url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;

        let wikitext = json["parse"]["wikitext"]["*"].as_str().unwrap_or("");

        let mut cycles = std::collections::HashMap::new();

        // Each table row has a Portal link with the number and a cycle name link.
        // Portal link: [[Portal "Name" (Zyklus)|N.]]  → gives cycle number
        // Name link:   [[Name (Zyklus)|Name]]          → gives cycle name
        // We parse the number from the portal link and the name from the name link
        // by processing each table row (delimited by |----).
        let number_re = regex::Regex::new(r#"\[\[Portal\s+"[^"]+"\s*\(Zyklus\)\|(\d+)\.\]\]"#)
            .map_err(|e| AdapterError::Parse(format!("Regex error: {e}")))?;
        let name_re = regex::Regex::new(r"\[\[([^\]\|:]+)\s*\(Zyklus\)\|([^\]]+)\]\]")
            .map_err(|e| AdapterError::Parse(format!("Regex error: {e}")))?;

        for row in wikitext.split("|----") {
            // Extract cycle number from Portal link
            let num = number_re
                .captures(row)
                .and_then(|c| c.get(1))
                .and_then(|m| m.as_str().parse::<u32>().ok());

            // Extract cycle name from name link (not Portal, not Kategorie:)
            let name = name_re.captures_iter(row).find_map(|c| {
                let link_target = c.get(1)?.as_str().trim();
                // Skip Portal links
                if link_target.starts_with("Portal") {
                    return None;
                }
                c.get(2).map(|m| m.as_str().to_string())
            });

            if let (Some(n), Some(name)) = (num, name) {
                cycles.insert(n, name);
            }
        }

        Ok(cycles)
    }

    /// Extract cycle number from the wikitext template name like `{{Roman Zyklus 05`.
    fn extract_cycle_number(wikitext: &str) -> Option<u32> {
        for line in wikitext.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("{{Roman Zyklus ") {
                let rest = trimmed.strip_prefix("{{Roman Zyklus ")?;
                // rest might be "05" or "05\n" or "05 |..."
                let num_str = rest.split(|c: char| !c.is_ascii_digit()).next()?;
                return num_str.parse::<u32>().ok();
            }
        }
        None
    }

    /// Parse wikitext template parameters from the `{{Roman Zyklus ...}}` infobox.
    /// Returns a map of `field_name` → value.
    fn parse_wikitext_infobox(wikitext: &str) -> std::collections::HashMap<String, String> {
        let mut fields = std::collections::HashMap::new();

        for line in wikitext.lines() {
            let original = line.trim();
            let stripped = original.trim_start_matches('|');
            if !stripped.is_empty()
                && stripped.len() < original.len()
                && let Some((key, value)) = stripped.split_once('=')
            {
                let key = key.trim().to_string();
                let value = value.trim().to_string();
                if !key.is_empty() && !value.is_empty() {
                    fields.insert(key, value);
                }
            }
        }

        fields
    }

    /// Strip `MediaWiki` markup (links, bold, etc.) from a value string.
    fn strip_wiki_markup(s: &str) -> String {
        let mut result = s.to_string();
        // Remove [[Target|Display]] → Display, [[Target]] → Target
        while let Some(start) = result.find("[[") {
            if let Some(end) = result[start..].find("]]") {
                let inner = &result[start + 2..start + end];
                let display = inner.split('|').next_back().unwrap_or(inner);
                let display = display.to_string();
                result = format!(
                    "{}{}{}",
                    &result[..start],
                    display,
                    &result[start + end + 2..]
                );
            } else {
                break;
            }
        }
        result.replace("'''", "").replace("''", "")
    }
}

impl Default for MaddraxAdapter {
    fn default() -> Self {
        Self::new().expect("Failed to build HTTP client")
    }
}

#[async_trait]
impl WikiAdapter for MaddraxAdapter {
    fn name(&self) -> &'static str {
        "maddrax"
    }

    fn display_name(&self) -> &'static str {
        "Maddrax \u{2013} Die dunkle Zukunft der Erde"
    }

    fn version(&self) -> &'static str {
        "1.0"
    }

    fn source_descriptor(&self) -> SourceDescriptor {
        SOURCE_DESCRIPTOR
    }

    fn covers_permitted(&self) -> bool {
        true
    }

    // Supported before the audit required dates (DI-012): the wiki still lacks some of them.
    fn publication_line(&self) -> PublicationLine {
        PublicationLine {
            requires_dates: false,
            ..PublicationLine::REGULAR
        }
    }

    fn reference_records(&self) -> Vec<lilly_importer_core::ReferenceRecord> {
        use lilly_importer_core::ReferenceRecord;
        vec![
            ReferenceRecord {
                issue_number: 1,
                title: "Der Gott aus dem Eis",
                authors: &["Jo Zybell"],
                published_at: chrono::NaiveDate::from_ymd_opt(2000, 2, 8).unwrap(),
            },
            ReferenceRecord {
                issue_number: 409,
                title: "Falsche Götter",
                authors: &["Jana Paradigi"],
                published_at: chrono::NaiveDate::from_ymd_opt(2015, 9, 22).unwrap(),
            },
            ReferenceRecord {
                issue_number: 555,
                title: "Das Echo des Wandlers",
                authors: &["Lucy Guth"],
                published_at: chrono::NaiveDate::from_ymd_opt(2021, 4, 27).unwrap(),
            },
        ]
    }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        Ok(SeriesData {
            name: "Maddrax \u{2013} Die dunkle Zukunft der Erde".to_string(),
            slug: "maddrax".to_string(),
            publisher: Some(BASTEI_LUEBBE.to_string()),
            genre: Some("Science-Fiction".to_string()),
            frequency: Some("14-t\u{00e4}gig".to_string()),
            total_issues: None,
            status: SeriesStatus::Running,
            source: SourceReference {
                source_key: SOURCE_DESCRIPTOR.source_key.to_string(),
                source_record_id: SOURCE_DESCRIPTOR.series_record_id.to_string(),
                source_url: SOURCE_DESCRIPTOR.series_url.to_string(),
            },
        })
    }

    async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
        // Pre-load cycle name mapping from the Zyklen page
        match self.fetch_cycle_names().await {
            Ok(names) => {
                let mut lock = self.cycle_names.write().await;
                *lock = names;
            }
            Err(e) => {
                tracing::warn!("Failed to fetch cycle names, cycles will use numbers: {e}");
            }
        }

        let mut all_issues = Vec::new();
        let mut consecutive_missing = 0u32;
        let mut current = 1u32;

        loop {
            self.rate_limit().await;

            let batch_end = current + BATCH_SIZE - 1;
            let found = self.probe_issue_batch(current, batch_end).await?;

            if found.is_empty() {
                consecutive_missing += BATCH_SIZE;
            } else {
                // Count consecutive missing from the end of this batch
                let max_found = found.iter().copied().max().unwrap_or(current);
                consecutive_missing = batch_end - max_found;
                all_issues.extend(found);
            }

            if consecutive_missing >= MAX_CONSECUTIVE_MISSING {
                break;
            }

            current = batch_end + 1;
        }

        if all_issues.is_empty() {
            return Err(AdapterError::Parse(
                "No issue numbers found via Quelle:MX redirects".to_string(),
            ));
        }

        all_issues.sort_unstable();
        all_issues.dedup();
        Ok(all_issues)
    }

    async fn fetch_issue_details(&self, issue_number: u32) -> Result<IssueData, AdapterError> {
        self.rate_limit().await;

        let url = format!(
            "{}/api.php?action=parse&page={}&prop=wikitext&redirects=1&format=json",
            self.request_base_url,
            urlencoding::encode(&format!("Quelle:MX{issue_number}"))
        );

        let response = self.client.get(&url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;

        if json.get("error").is_some() {
            return Err(AdapterError::NotFound(format!(
                "Issue {issue_number} not found"
            )));
        }

        let wiki_title = json["parse"]["title"].as_str().unwrap_or("").to_string();

        let wikitext = json["parse"]["wikitext"]["*"]
            .as_str()
            .ok_or_else(|| AdapterError::Parse("Missing wikitext in API response".to_string()))?;

        // Resolve cycle name from template header (e.g. "Roman Zyklus 05" → "Daa'muren")
        let cycle = match Self::extract_cycle_number(wikitext) {
            Some(num) => self.cycle_names.read().await.get(&num).cloned(),
            None => None,
        };

        map_issue_details(issue_number, &wiki_title, wikitext, cycle)
    }

    async fn fetch_cover(
        &self,
        issue_number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        self.rate_limit().await;

        let url = format!(
            "{}/api.php?action=query&generator=images&titles={}&redirects=1&gimlimit=max&prop=imageinfo&iiprop=url%7Csha1%7Ctimestamp&format=json&formatversion=2",
            self.request_base_url,
            urlencoding::encode(&format!("Quelle:MX{issue_number}"))
        );

        let response = self.client.get(&url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;

        let Some(reference) = extract_cover_reference(&json, issue_number)? else {
            return Ok(CoverFetchResult::Missing);
        };

        if known_source_sha1 == Some(reference.identity.source_sha1.as_str()) {
            return Ok(CoverFetchResult::Unchanged(reference.identity));
        }

        let data = download_cover_image(&self.client, &reference.download_url).await?;

        Ok(CoverFetchResult::Downloaded {
            data,
            identity: reference.identity,
        })
    }
}

fn map_issue_details(
    issue_number: u32,
    wiki_title: &str,
    wikitext: &str,
    cycle: Option<String>,
) -> Result<IssueData, AdapterError> {
    let fields = MaddraxAdapter::parse_wikitext_infobox(wikitext);
    let title = fields.get("Titel").map_or_else(
        || {
            if wiki_title.is_empty() {
                format!("Maddrax {issue_number}")
            } else {
                wiki_title.to_string()
            }
        },
        |s| MaddraxAdapter::strip_wiki_markup(s),
    );
    let author = fields
        .get("Autor")
        .map(|s| MaddraxAdapter::strip_wiki_markup(s));
    let authors: Vec<String> = author.map_or_default(|a| {
        a.split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    });

    // Split comma-separated cover artists
    let cover_artists: Vec<String> = fields
        .get("Titelbildzeichner")
        .map(|s| MaddraxAdapter::strip_wiki_markup(s))
        .map_or_default(|a| {
            a.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        });

    let keywords: Vec<String> = fields
        .get("Schlagworte")
        .map(|s| MaddraxAdapter::strip_wiki_markup(s))
        .map_or_default(|a| {
            a.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        });

    let raw_notes = fields
        .get("Besonderes")
        .map_or_default(|s| MaddraxAdapter::strip_wiki_markup(s));
    let (part_number, part_total, notes) = parse_multipart_and_notes(&raw_notes);

    let date_text = fields
        .get("Erscheinungsdatum")
        .map(|value| MaddraxAdapter::strip_wiki_markup(value));
    let published_at = crate::publication_date::parse(date_text.as_deref(), parse_german_date)?;

    let source_url = format!(
        "{MADDRAXIKON_BASE}/wiki/{}",
        urlencoding::encode(wiki_title)
    );

    Ok(IssueData {
        issue_number,
        title,
        authors,
        published_at,
        part_number,
        part_total,
        cycle,
        cover_artists,
        keywords,
        notes,
        source: SourceReference {
            source_key: SOURCE_DESCRIPTOR.source_key.to_string(),
            source_record_id: format!("Quelle:MX{issue_number}"),
            source_url,
        },
    })
}

fn parse_multipart_and_notes(raw: &str) -> (Option<u32>, Option<u32>, Vec<String>) {
    let part_pattern = regex::Regex::new(r"(?i)^teil\s+(\d+)\s+von\s+(\d+)\.?$")
        .expect("multipart regex must be valid");
    let mut part = None;
    let mut notes = Vec::new();

    for segment in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let parsed = part_pattern.captures(segment).and_then(|captures| {
            let number = captures.get(1)?.as_str().parse::<u32>().ok()?;
            let total = captures.get(2)?.as_str().parse::<u32>().ok()?;
            (number > 0 && number <= total).then_some((number, total))
        });

        if part.is_none()
            && let Some(parsed) = parsed
        {
            part = Some(parsed);
        } else {
            notes.push(segment.to_string());
        }
    }

    let (part_number, part_total) =
        part.map_or((None, None), |(number, total)| (Some(number), Some(total)));
    (part_number, part_total, notes)
}

fn extract_cover_reference(
    json: &serde_json::Value,
    issue_number: u32,
) -> Result<Option<CoverReference>, AdapterError> {
    validate_mediawiki_response(json)?;
    let Some(pages) = json["query"]["pages"].as_array() else {
        return Ok(None);
    };
    let candidates = pages
        .iter()
        .filter(|page| {
            page["title"]
                .as_str()
                .is_some_and(|title| is_issue_cover_title(title, issue_number))
        })
        .collect::<Vec<_>>();
    if candidates.is_empty() {
        return Ok(None);
    }
    if candidates.len() > 1 {
        return Err(AdapterError::Parse(format!(
            "Issue {issue_number} has multiple canonical cover candidates"
        )));
    }
    cover_reference_from_page(candidates[0]).map(Some)
}

fn is_issue_cover_title(title: &str, issue_number: u32) -> bool {
    let file_name = title.rsplit(':').next().unwrap_or(title);
    let Some((stem, extension)) = file_name.rsplit_once('.') else {
        return false;
    };
    matches!(
        extension.to_ascii_lowercase().as_str(),
        "jpg" | "jpeg" | "png" | "webp"
    ) && stem.eq_ignore_ascii_case(&format!("{issue_number:03}tibi"))
}

fn parse_german_date(s: &str) -> Option<chrono::NaiveDate> {
    let trimmed = s.trim();

    // Try numeric format first: "15.03.2026"
    if let Ok(date) = chrono::NaiveDate::parse_from_str(trimmed, "%d.%m.%Y") {
        return Some(date);
    }

    // Handle German month names: "15. März 2026"
    let german_months = [
        ("Januar", "01"),
        ("Februar", "02"),
        ("März", "03"),
        ("April", "04"),
        ("Mai", "05"),
        ("Juni", "06"),
        ("Juli", "07"),
        ("August", "08"),
        ("September", "09"),
        ("Oktober", "10"),
        ("November", "11"),
        ("Dezember", "12"),
    ];

    for (name, num) in &german_months {
        if trimmed.contains(name) {
            let normalized = trimmed.replace(name, num);
            // "15. 03 2026" → parse with spaces
            if let Ok(date) = chrono::NaiveDate::parse_from_str(&normalized, "%d. %m %Y") {
                return Some(date);
            }
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use image::{DynamicImage, ImageBuffer, ImageFormat, Rgba};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    #[test]
    fn test_adapter_name() {
        let adapter = MaddraxAdapter::new().unwrap();
        assert_eq!(adapter.name(), "maddrax");
    }

    #[test]
    fn test_adapter_display_name() {
        let adapter = MaddraxAdapter::new().unwrap();
        assert!(adapter.display_name().contains("Maddrax"));
    }

    #[test]
    fn test_adapter_version() {
        let adapter = MaddraxAdapter::new().unwrap();
        assert_eq!(adapter.version(), "1.0");
    }

    #[test]
    fn source_descriptor_is_stable_and_authoritative() {
        let descriptor = MaddraxAdapter::new().unwrap().source_descriptor();
        assert_eq!(descriptor.source_key, "maddraxikon");
        assert_eq!(descriptor.series_record_id, "Hauptseite");
        assert_eq!(descriptor.allowed_host, "de.maddraxikon.com");
    }

    #[tokio::test]
    async fn test_fetch_series_metadata() {
        let adapter = MaddraxAdapter::new().unwrap();
        let metadata = adapter.fetch_series_metadata().await.unwrap();
        assert_eq!(metadata.slug, "maddrax");
        assert_eq!(metadata.status, SeriesStatus::Running);
        assert_eq!(metadata.publisher.as_deref(), Some("Bastei Lübbe"));
        assert_eq!(metadata.source.source_key, "maddraxikon");
    }

    #[test]
    fn reference_issues_map_to_expected_metadata_and_provenance() {
        let adapter = MaddraxAdapter::new().unwrap();
        let fixtures = [
            (1, include_str!("../../tests/fixtures/maddrax/mx0001.wiki")),
            (
                409,
                include_str!("../../tests/fixtures/maddrax/mx0409.wiki"),
            ),
            (
                555,
                include_str!("../../tests/fixtures/maddrax/mx0555.wiki"),
            ),
        ];
        let references = adapter.reference_records();
        assert_eq!(references.len(), fixtures.len());

        for reference in references {
            let fixture = fixtures
                .iter()
                .find_map(|(number, fixture)| {
                    (*number == reference.issue_number).then_some(*fixture)
                })
                .expect("every pinned record must have a local fixture");
            let issue =
                map_issue_details(reference.issue_number, reference.title, fixture, None).unwrap();
            let issue = lilly_importer_core::normalize_and_validate_issue(
                SOURCE_DESCRIPTOR,
                reference.issue_number,
                issue,
            )
            .unwrap();
            assert_eq!(issue.title, reference.title);
            assert_eq!(
                issue.authors,
                reference
                    .authors
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
            );
            assert_eq!(issue.published_at, Some(reference.published_at));
            assert_eq!(issue.source.source_key, "maddraxikon");
            assert_eq!(
                issue.source.source_record_id,
                format!("Quelle:MX{}", reference.issue_number)
            );
        }
    }

    #[test]
    fn publication_dates_distinguish_missing_values_from_malformed_source_data() {
        for value in ["", "?", "unbekannt"] {
            let wiki = format!(
                "{{{{Roman\n|Titel = Example\n|Autor = Author\n|Erscheinungsdatum = {value}\n}}}}"
            );
            let issue = map_issue_details(2, "Example", &wiki, None).unwrap();
            assert_eq!(issue.published_at, None);
        }
        let wiki =
            "{{Roman\n|Titel = Example\n|Autor = Author\n|Erscheinungsdatum = 31.02.2024\n}}";
        assert!(matches!(
            map_issue_details(2, "Example", wiki, None),
            Err(AdapterError::Parse(_))
        ));
    }

    #[test]
    fn mx695_fixture_reproduces_future_stub_with_missing_author() {
        let issue = map_issue_details(
            695,
            "Trans-Meeraka-Express",
            include_str!("../../tests/fixtures/maddrax/mx0695.wiki"),
            None,
        )
        .unwrap();

        assert_eq!(issue.title, "Trans-Meeraka-Express");
        assert_eq!(issue.authors, [] as [std::string::String; 0]);
        assert_eq!(
            issue.published_at,
            chrono::NaiveDate::from_ymd_opt(2026, 9, 5)
        );

        let error = lilly_importer_core::normalize_and_validate_issue(
            SOURCE_DESCRIPTOR,
            issue.issue_number,
            issue,
        )
        .expect_err("full validation must reproduce the missing-author failure");
        assert_eq!(error.to_string(), "Parse error: Issue 695 has no author");
    }

    #[test]
    fn test_parse_wikitext_infobox() {
        let wikitext = r"{{Roman Zyklus 01
|NummerVor = &nbsp;
|Nummer = 1
|NummerNach = 2
|Titel = Der Gott aus dem Eis
|Autor = Jo Zybell
|Erscheinungsdatum = 08.02.2000
|Titelbildzeichner = Koveck
}}Some text after";
        let fields = MaddraxAdapter::parse_wikitext_infobox(wikitext);
        assert_eq!(fields.get("Titel").unwrap(), "Der Gott aus dem Eis");
        assert_eq!(fields.get("Autor").unwrap(), "Jo Zybell");
        assert_eq!(fields.get("Nummer").unwrap(), "1");
        assert_eq!(fields.get("Erscheinungsdatum").unwrap(), "08.02.2000");
    }

    #[test]
    fn test_parse_wikitext_infobox_empty() {
        let fields = MaddraxAdapter::parse_wikitext_infobox("No template here");
        assert!(fields.is_empty());
    }

    #[test]
    fn test_strip_wiki_markup_link_with_display() {
        let result = MaddraxAdapter::strip_wiki_markup("[[Maddrax-Taschenbücher|Taschenbuch]]");
        assert_eq!(result, "Taschenbuch");
    }

    #[test]
    fn test_strip_wiki_markup_plain_link() {
        let result = MaddraxAdapter::strip_wiki_markup("[[Jo Zybell]]");
        assert_eq!(result, "Jo Zybell");
    }

    #[test]
    fn test_strip_wiki_markup_bold() {
        let result = MaddraxAdapter::strip_wiki_markup("'''bold text'''");
        assert_eq!(result, "bold text");
    }

    #[test]
    fn test_strip_wiki_markup_no_markup() {
        let result = MaddraxAdapter::strip_wiki_markup("plain text");
        assert_eq!(result, "plain text");
    }

    #[test]
    fn test_parse_german_date_dot_format() {
        let date = parse_german_date("15.03.2026");
        assert_eq!(
            date,
            Some(chrono::NaiveDate::from_ymd_opt(2026, 3, 15).unwrap())
        );
    }

    #[test]
    fn test_parse_german_date_invalid() {
        assert!(parse_german_date("invalid").is_none());
    }

    #[test]
    fn test_parse_german_date_german_month_name() {
        let date = parse_german_date("15. März 2026");
        assert_eq!(
            date,
            Some(chrono::NaiveDate::from_ymd_opt(2026, 3, 15).unwrap())
        );
    }

    #[test]
    fn test_parse_german_date_dezember() {
        let date = parse_german_date("24. Dezember 2025");
        assert_eq!(
            date,
            Some(chrono::NaiveDate::from_ymd_opt(2025, 12, 24).unwrap())
        );
    }

    #[test]
    fn test_default_adapter() {
        let adapter = MaddraxAdapter::default();
        assert_eq!(adapter.name(), "maddrax");
    }

    #[test]
    fn test_with_delay() {
        let adapter = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::from_millis(100));
        assert_eq!(adapter.delay, Duration::from_millis(100));
    }

    #[test]
    fn structured_cover_selection_rejects_unrelated_images_and_order() {
        for issue_number in [5, 18, 35, 38] {
            let expected = format!("{issue_number:03}tibi.jpg");
            let response = cover_query_fixture(&[
                image_page("Disambig-dark.jpg", "1"),
                image_page(&format!("Tibi{issue_number:03}skizze.jpg"), "2"),
                image_page(&expected, "3"),
                image_page(&format!("{issue_number:03}tibi-bulgarien.jpg"), "4"),
            ]);

            let reference = extract_cover_reference(&response, issue_number)
                .unwrap()
                .unwrap();
            assert_eq!(reference.identity.file_name, expected);
        }
    }

    #[test]
    fn structured_cover_selection_is_independent_of_page_order() {
        let first = cover_query_fixture(&[
            image_page("Disambig-dark.jpg", "1"),
            image_page("005tibi.jpg", "2"),
        ]);
        let second = cover_query_fixture(&[
            image_page("005tibi.jpg", "2"),
            image_page("Disambig-dark.jpg", "1"),
        ]);

        assert_eq!(
            extract_cover_reference(&first, 5).unwrap(),
            extract_cover_reference(&second, 5).unwrap()
        );
    }

    #[test]
    fn structured_cover_selection_requires_exactly_one_canonical_candidate() {
        let missing = cover_query_fixture(&[
            image_page("Disambig-dark.jpg", "1"),
            image_page("Tibi005skizze.jpg", "2"),
            image_page("005tibi-bulgarien.jpg", "3"),
        ]);
        assert_eq!(extract_cover_reference(&missing, 5).unwrap(), None);

        let ambiguous = cover_query_fixture(&[
            image_page("005tibi.jpg", "1"),
            image_page("005tibi.png", "2"),
        ]);
        assert!(matches!(
            extract_cover_reference(&ambiguous, 5),
            Err(AdapterError::Parse(message)) if message.contains("multiple canonical")
        ));
    }

    #[test]
    fn cover_title_matching_is_strict_and_supports_later_issues() {
        assert!(is_issue_cover_title("Datei:001tibi.jpg", 1));
        assert!(is_issue_cover_title("File:409TIBI.WEBP", 409));
        assert!(!is_issue_cover_title("Datei:Disambig-dark.jpg", 5));
        assert!(!is_issue_cover_title("Datei:Tibi005skizze.jpg", 5));
        assert!(!is_issue_cover_title("Datei:005tibi-bulgarien.jpg", 5));
        assert!(!is_issue_cover_title("Datei:006tibi.jpg", 5));
        assert!(!is_issue_cover_title("Datei:005tibi.gif", 5));
    }

    #[tokio::test]
    async fn known_source_sha1_skips_only_the_image_download() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let image_downloads = Arc::new(AtomicUsize::new(0));
        let server_downloads = image_downloads.clone();
        let mut encoded_image = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(ImageBuffer::from_pixel(1, 1, Rgba([20, 40, 60, 255])))
            .write_to(&mut encoded_image, ImageFormat::Png)
            .unwrap();
        let encoded_image = encoded_image.into_inner();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let mut request = vec![0_u8; 8 * 1024];
                let length = stream.read(&mut request).await.unwrap();
                let request = String::from_utf8_lossy(&request[..length]);
                let (content_type, body) = if request.starts_with("GET /cover.png ") {
                    server_downloads.fetch_add(1, Ordering::SeqCst);
                    ("image/png", encoded_image.clone())
                } else {
                    let body = serde_json::json!({
                        "query": { "pages": [{
                            "title": "Datei:005tibi.png",
                            "imageinfo": [{
                                "url": format!("http://{address}/cover.png"),
                                "sha1": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                                "timestamp": "2026-08-14T12:00:00Z"
                            }]
                        }] }
                    })
                    .to_string()
                    .into_bytes();
                    ("application/json", body)
                };
                let headers = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                stream.write_all(headers.as_bytes()).await.unwrap();
                stream.write_all(&body).await.unwrap();
            }
        });
        let adapter = MaddraxAdapter::new()
            .unwrap()
            .with_delay(Duration::ZERO)
            .with_request_base_url(format!("http://{address}"));

        assert!(matches!(
            adapter
                .fetch_cover(5, Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
                .await
                .unwrap(),
            CoverFetchResult::Unchanged(_)
        ));
        assert_eq!(image_downloads.load(Ordering::SeqCst), 0);

        assert!(matches!(
            adapter.fetch_cover(5, None).await.unwrap(),
            CoverFetchResult::Downloaded { .. }
        ));
        assert_eq!(image_downloads.load(Ordering::SeqCst), 1);
        server.abort();
    }

    fn image_page(file_name: &str, sha_digit: &str) -> serde_json::Value {
        serde_json::json!({
            "title": format!("Datei:{file_name}"),
            "imageinfo": [{
                "url": format!("https://de.maddraxikon.com/images/{file_name}"),
                "sha1": sha_digit.repeat(40),
                "timestamp": "2026-08-14T12:00:00Z"
            }]
        })
    }

    fn cover_query_fixture(pages: &[serde_json::Value]) -> serde_json::Value {
        serde_json::json!({ "query": { "pages": pages } })
    }

    #[test]
    fn test_extract_cycle_number() {
        assert_eq!(
            MaddraxAdapter::extract_cycle_number("{{Roman Zyklus 01\n|Nummer = 1"),
            Some(1)
        );
        assert_eq!(
            MaddraxAdapter::extract_cycle_number("{{Roman Zyklus 05\n|Nummer = 100"),
            Some(5)
        );
        assert_eq!(
            MaddraxAdapter::extract_cycle_number("{{Roman Zyklus 19\n|Nummer = 680"),
            Some(19)
        );
    }

    #[test]
    fn test_extract_cycle_number_none() {
        assert_eq!(MaddraxAdapter::extract_cycle_number("No template"), None);
        assert_eq!(MaddraxAdapter::extract_cycle_number("{{Template}}"), None);
    }

    #[test]
    fn test_parse_wikitext_infobox_with_extra_fields() {
        let wikitext = "{{Roman Zyklus 01\n\
            |Nummer = 1\n\
            |Titel = Der Gott aus dem Eis\n\
            |Autor = Jo Zybell\n\
            |Titelbildzeichner = Koveck\n\
            |Schlagworte = Kometeneinschlag, Taratzen, Feuervogel\n\
            |Besonderes = Teil 1 von 2\n\
            |Erscheinungsdatum = 08.02.2000\n\
            }}";
        let fields = MaddraxAdapter::parse_wikitext_infobox(wikitext);
        assert_eq!(fields.get("Titelbildzeichner").unwrap(), "Koveck");
        assert_eq!(
            fields.get("Schlagworte").unwrap(),
            "Kometeneinschlag, Taratzen, Feuervogel"
        );
        assert_eq!(fields.get("Besonderes").unwrap(), "Teil 1 von 2");
    }

    #[test]
    fn test_parse_multipart_only() {
        assert_eq!(
            parse_multipart_and_notes("Teil 1 von 2"),
            (Some(1), Some(2), vec![])
        );
    }

    #[test]
    fn test_parse_multipart_between_other_notes() {
        assert_eq!(
            parse_multipart_and_notes("Jubiläumsband, Teil 2 von 3, Mit Poster"),
            (
                Some(2),
                Some(3),
                vec!["Jubiläumsband".to_string(), "Mit Poster".to_string()]
            )
        );
    }

    #[test]
    fn test_parse_multipart_is_case_and_whitespace_insensitive() {
        assert_eq!(
            parse_multipart_and_notes("  TEIL   3   VON  4. "),
            (Some(3), Some(4), vec![])
        );
    }

    #[test]
    fn test_parse_multipart_rejects_invalid_positions_without_losing_note() {
        for raw in ["Teil 0 von 2", "Teil 3 von 2", "Teil x von y"] {
            assert_eq!(
                parse_multipart_and_notes(raw),
                (None, None, vec![raw.to_string()])
            );
        }
    }

    #[test]
    fn test_parse_multipart_empty() {
        assert_eq!(parse_multipart_and_notes(""), (None, None, vec![]));
    }
}
