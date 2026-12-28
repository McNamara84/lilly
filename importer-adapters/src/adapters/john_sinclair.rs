mod editions;

use std::collections::HashMap;
use std::time::Duration;

use async_trait::async_trait;
use chrono::NaiveDate;
#[cfg(test)]
use chrono::Utc;
use reqwest::Client;

use crate::cover_image::{CoverReference, cover_reference_from_page, download_cover_image};
use crate::http::{parse_json, validate_mediawiki_response};
use crate::series_media::BASTEI_LUEBBE;
use lilly_importer_core::{
    AdapterError, CoverFetchResult, EditionPlan, IssueData, NovelData, PublicationLine, SeriesData,
    SeriesStatus, SourceDescriptor, SourceReference, WikiAdapter,
};

const BASE_URL: &str = "https://www.gruselroman-wiki.de";
const OVERVIEW_PAGE: &str = "JS_Romanhefte";
const SOURCE_DESCRIPTOR: SourceDescriptor = SourceDescriptor {
    source_key: "gruselroman-wiki",
    display_name: "Gruselroman-Wiki",
    allowed_host: "www.gruselroman-wiki.de",
    series_name: "Geisterjäger John Sinclair",
    series_slug: "john-sinclair",
    series_record_id: OVERVIEW_PAGE,
    series_url: "https://www.gruselroman-wiki.de/index.php?title=JS_Romanhefte",
};
const DEFAULT_DELAY_MS: u64 = 500;

#[derive(Debug, Clone, PartialEq, Eq)]
struct IssueSummary {
    issue_number: u32,
    page_title: String,
    title: String,
    authors: Vec<String>,
    published_at: Option<NaiveDate>,
    part_number: Option<u32>,
    part_total: Option<u32>,
    cover_artists: Vec<String>,
}

struct WikiPage {
    /// The current title, which differs from the requested one after a renaming.
    title: String,
    wikitext: String,
}

pub struct JohnSinclairAdapter {
    client: Client,
    request_base_url: String,
    pub(crate) delay: Duration,
    #[cfg(test)]
    today_override: Option<NaiveDate>,
    issue_index: tokio::sync::RwLock<HashMap<u32, IssueSummary>>,
}

impl JohnSinclairAdapter {
    /// Creates a new adapter for the regular John Sinclair series.
    ///
    /// # Errors
    ///
    /// Returns an error if the HTTP client cannot be constructed.
    pub fn new() -> Result<Self, AdapterError> {
        Ok(Self {
            client: Self::build_client(Duration::from_secs(30))?,
            request_base_url: BASE_URL.to_string(),
            delay: Duration::from_millis(DEFAULT_DELAY_MS),
            #[cfg(test)]
            today_override: None,
            issue_index: tokio::sync::RwLock::new(HashMap::new()),
        })
    }

    fn build_client(timeout: Duration) -> Result<Client, AdapterError> {
        Ok(Client::builder()
            .user_agent("LILLY-Importer/0.1 (Heftroman-Collection-Manager)")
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

    #[cfg(test)]
    #[must_use]
    fn with_today(mut self, today: NaiveDate) -> Self {
        self.today_override = Some(today);
        self
    }

    async fn rate_limit(&self) {
        tokio::time::sleep(self.delay).await;
    }

    #[cfg(test)]
    fn today(&self) -> NaiveDate {
        self.today_override.unwrap_or_else(|| {
            Utc::now()
                .with_timezone(&chrono_tz::Europe::Berlin)
                .date_naive()
        })
    }

    async fn fetch_page(&self, page: &str) -> Result<WikiPage, AdapterError> {
        self.rate_limit().await;
        let url = format!(
            "{}/api.php?action=parse&page={}&prop=wikitext&redirects=1&format=json",
            self.request_base_url,
            urlencoding::encode(page)
        );
        let response = self.client.get(url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;
        if let Some(error) = json.get("error") {
            return Err(AdapterError::NotFound(error.to_string()));
        }
        let parsed = &json["parse"];
        let wikitext = parsed["wikitext"]["*"]
            .as_str()
            .ok_or_else(|| AdapterError::Parse(format!("Missing wikitext for page '{page}'")))?;
        Ok(WikiPage {
            title: parsed["title"].as_str().unwrap_or(page).to_string(),
            wikitext: wikitext.to_string(),
        })
    }

    /// The image of a page whose file name consists of this code, for example `JS0001`.
    async fn fetch_page_cover(
        &self,
        page_title: &str,
        code: &str,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        self.rate_limit().await;
        let url = format!(
            "{}/api.php?action=query&generator=images&titles={}&redirects=1&gimlimit=max&prop=imageinfo&iiprop=url%7Csha1%7Ctimestamp&format=json&formatversion=2",
            self.request_base_url,
            urlencoding::encode(page_title)
        );
        let response = self.client.get(url).send().await?.error_for_status()?;
        let json = parse_json(response).await?;
        let Some(reference) = extract_cover_reference(&json, code)? else {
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

    async fn ensure_index(&self) -> Result<(), AdapterError> {
        if self.issue_index.read().await.is_empty() {
            self.fetch_issue_list().await?;
        }
        Ok(())
    }

    fn parse_overview(wikitext: &str) -> Result<Vec<IssueSummary>, AdapterError> {
        let title_link =
            regex::Regex::new(r"\[\[(JS\s+(\d+)\s*[-–—]\s*[^|\]]+)(?:\|([^\]]+))?\]\]")
                .map_err(|error| AdapterError::Parse(format!("Invalid title regex: {error}")))?;
        let mut summaries = HashMap::new();
        let mut source_numbers = Vec::new();

        for raw_line in wikitext.lines() {
            let line = raw_line.trim();
            if !line.starts_with('|') {
                continue;
            }
            let columns: Vec<&str> = line
                .trim_start_matches('|')
                .split("||")
                .map(str::trim)
                .collect();
            let Ok(displayed_number) = columns[0].parse::<u32>() else {
                continue;
            };
            let Some(captures) = columns.get(1).and_then(|title| title_link.captures(title)) else {
                return Err(AdapterError::Parse(format!(
                    "Issue {displayed_number} has no canonical JS page link"
                )));
            };
            let page_title = captures
                .get(1)
                .map(|value| value.as_str().trim().to_string())
                .ok_or_else(|| AdapterError::Parse("Missing page title capture".to_string()))?;
            let canonical_number = captures
                .get(2)
                .and_then(|value| value.as_str().parse::<u32>().ok())
                .ok_or_else(|| {
                    AdapterError::Parse(format!(
                        "Invalid canonical issue number for row {displayed_number}"
                    ))
                })?;
            let title = captures
                .get(3)
                .map_or_else(|| title_after_number(&page_title), |value| value.as_str())
                .trim()
                .to_string();
            let (part_number, part_total) =
                parse_part_position(columns.get(4).copied().unwrap_or_default());
            let date_text = columns.get(5).map(|value| strip_wiki_markup(value));
            let summary = IssueSummary {
                issue_number: canonical_number,
                page_title,
                title,
                authors: parse_people(columns.get(2).copied().unwrap_or_default()),
                cover_artists: parse_people(columns.get(3).copied().unwrap_or_default()),
                part_number,
                part_total,
                published_at: crate::publication_date::parse(
                    date_text.as_deref(),
                    parse_german_date,
                )?,
            };

            if summaries.insert(canonical_number, summary).is_some() {
                return Err(AdapterError::Parse(format!(
                    "Duplicate canonical issue number {canonical_number}"
                )));
            }
            source_numbers.push((displayed_number, canonical_number));
        }

        if summaries.is_empty() {
            return Err(AdapterError::Parse(
                "No John Sinclair issue rows found on overview page".to_string(),
            ));
        }

        for (index, &(displayed_number, canonical_number)) in source_numbers.iter().enumerate() {
            if displayed_number != canonical_number
                && !is_recoverable_display_number_typo(&source_numbers, index)
            {
                return Err(AdapterError::Parse(format!(
                    "Displayed issue number {displayed_number} differs from canonical number \
                     {canonical_number}"
                )));
            }
        }

        let mut result: Vec<IssueSummary> = summaries.into_values().collect();
        result.sort_by_key(|summary| summary.issue_number);
        Ok(result)
    }

    #[cfg(test)]
    fn filter_published(summaries: Vec<IssueSummary>, today: NaiveDate) -> Vec<IssueSummary> {
        summaries
            .into_iter()
            .filter(|summary| summary.published_at.is_none_or(|date| date <= today))
            .collect()
    }
}

// The overview occasionally repeats the next row's number in the display column. Only trust the
// canonical link when both adjacent rows prove that this is exactly that one-row typo.
fn is_recoverable_display_number_typo(source_numbers: &[(u32, u32)], index: usize) -> bool {
    let Some(&(displayed_number, canonical_number)) = source_numbers.get(index) else {
        return false;
    };
    let Some(previous) = index
        .checked_sub(1)
        .and_then(|previous_index| source_numbers.get(previous_index))
    else {
        return false;
    };
    let Some(next) = source_numbers.get(index + 1) else {
        return false;
    };

    previous.0 == previous.1
        && previous.1.checked_add(1) == Some(canonical_number)
        && canonical_number.checked_add(1) == Some(displayed_number)
        && *next == (displayed_number, displayed_number)
}

impl Default for JohnSinclairAdapter {
    fn default() -> Self {
        Self::new().expect("Failed to build HTTP client")
    }
}

#[async_trait]
impl WikiAdapter for JohnSinclairAdapter {
    fn name(&self) -> &'static str {
        "john-sinclair"
    }

    fn display_name(&self) -> &'static str {
        "Geisterjäger John Sinclair"
    }

    fn version(&self) -> &'static str {
        "0.4"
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

    fn editions(&self) -> Vec<EditionPlan> {
        editions::EDITIONS.to_vec()
    }

    fn reference_records(&self) -> Vec<lilly_importer_core::ReferenceRecord> {
        use lilly_importer_core::ReferenceRecord;
        vec![
            ReferenceRecord {
                issue_number: 1,
                title: "Im Nachtclub der Vampire",
                authors: &["Jason Dark"],
                published_at: chrono::NaiveDate::from_ymd_opt(1978, 1, 17).unwrap(),
            },
            ReferenceRecord {
                issue_number: 1000,
                title: "Das Schwert des Salomo",
                authors: &["Jason Dark"],
                published_at: chrono::NaiveDate::from_ymd_opt(1997, 9, 1).unwrap(),
            },
            ReferenceRecord {
                issue_number: 2303,
                title: "Die Hure Babylon",
                authors: &["Ian Rolf Hill"],
                published_at: chrono::NaiveDate::from_ymd_opt(2022, 8, 30).unwrap(),
            },
        ]
    }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        Ok(SeriesData {
            name: "Geisterjäger John Sinclair".to_string(),
            slug: "john-sinclair".to_string(),
            publisher: Some(BASTEI_LUEBBE.to_string()),
            genre: Some("Horror / Grusel".to_string()),
            frequency: Some("wöchentlich".to_string()),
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
        let page = self.fetch_page(OVERVIEW_PAGE).await?;
        let summaries = Self::parse_overview(&page.wikitext)?;
        let numbers = summaries
            .iter()
            .map(|summary| summary.issue_number)
            .collect();
        *self.issue_index.write().await = summaries
            .into_iter()
            .map(|summary| (summary.issue_number, summary))
            .collect();
        Ok(numbers)
    }

    async fn fetch_issue_details(&self, issue_number: u32) -> Result<IssueData, AdapterError> {
        self.ensure_index().await?;
        let summary = self
            .issue_index
            .read()
            .await
            .get(&issue_number)
            .cloned()
            .ok_or_else(|| AdapterError::NotFound(format!("Issue {issue_number} not found")))?;
        let page = self.fetch_page(&summary.page_title).await?;
        map_issue_details(summary, &page.wikitext)
    }

    async fn fetch_additional_novel(&self, number: u32) -> Result<NovelData, AdapterError> {
        let page = self
            .fetch_page(editions::additional_novel_page(number)?)
            .await?;
        editions::map_additional_novel(number, &page)
    }

    async fn fetch_cover(
        &self,
        issue_number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        self.ensure_index().await?;
        let page_title = self
            .issue_index
            .read()
            .await
            .get(&issue_number)
            .map(|summary| summary.page_title.clone())
            .ok_or_else(|| AdapterError::NotFound(format!("Issue {issue_number} not found")))?;
        self.fetch_page_cover(
            &page_title,
            &format!("JS{issue_number:04}"),
            known_source_sha1,
        )
        .await
    }

    async fn fetch_additional_cover(
        &self,
        number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        let (issue_number, page) = editions::gespenster_krimi_issue(number).ok_or_else(|| {
            AdapterError::NotFound(format!("Additional novel {number} has no earlier cover"))
        })?;
        self.fetch_page_cover(page, &format!("GK{issue_number:03}"), known_source_sha1)
            .await
    }
}

fn map_issue_details(summary: IssueSummary, wikitext: &str) -> Result<IssueData, AdapterError> {
    let fields = parse_infobox_fields(wikitext);
    let authors = fields
        .get("Autoren")
        .map_or_else(|| summary.authors.clone(), |value| parse_people(value));
    let cover_artists = fields
        .get("Cover")
        .or_else(|| fields.get("Coverzeichner"))
        .map_or_else(
            || summary.cover_artists.clone(),
            |value| parse_people(value),
        );
    let date_text = fields
        .get("Erscheinungsdatum")
        .map(|value| strip_wiki_markup(value));
    let published_at = crate::publication_date::parse(date_text.as_deref(), parse_german_date)?
        .or(summary.published_at);
    let (detail_part_number, detail_part_total) = fields
        .get("Teil")
        .map_or((None, None), |value| parse_part_position(value));
    let (part_number, part_total) = if detail_part_number.is_some() {
        (detail_part_number, detail_part_total)
    } else {
        (summary.part_number, summary.part_total)
    };
    let notes = fields
        .get("Besonderes")
        .map_or_default(|value| parse_notes(value));
    let source_record_id = summary.page_title;

    Ok(IssueData {
        issue_number: summary.issue_number,
        title: summary.title,
        authors,
        published_at,
        part_number,
        part_total,
        cycle: None,
        cover_artists,
        keywords: Vec::new(),
        notes,
        source: SourceReference {
            source_key: SOURCE_DESCRIPTOR.source_key.to_string(),
            source_url: page_url(&source_record_id),
            source_record_id,
        },
    })
}

fn page_url(page_title: &str) -> String {
    format!(
        "{BASE_URL}/index.php?title={}",
        urlencoding::encode(&page_title.replace(' ', "_"))
    )
}

/// The part of a page title such as `JS 0001 - Im Nachtclub der Vampire` that names the novel.
fn title_after_number(page_title: &str) -> &str {
    page_title
        .split_once(['-', '–', '—'])
        .map_or(page_title, |(_number, title)| title)
        .trim()
}

fn parse_notes(value: &str) -> Vec<String> {
    strip_wiki_markup(value)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn parse_infobox_fields(wikitext: &str) -> HashMap<String, String> {
    let mut fields = HashMap::new();
    let lines: Vec<&str> = wikitext.lines().collect();
    let mut index = 0usize;
    while index < lines.len() {
        let line = lines[index].trim();
        if line.starts_with('|')
            && !line.starts_with("|-")
            && !line.starts_with("|colspan")
            && let Some((key, first_value)) = line.trim_start_matches('|').split_once("||")
        {
            let mut value_parts = vec![first_value.trim()];
            let mut next = index + 1;
            while next < lines.len() {
                let candidate = lines[next].trim();
                if candidate == "|-" || candidate == "|}" {
                    break;
                }
                if !candidate.is_empty() {
                    value_parts.push(candidate);
                }
                next += 1;
            }
            fields.insert(key.trim().to_string(), value_parts.join("\n"));
            index = next;
            continue;
        }
        index += 1;
    }
    fields
}

fn parse_people(value: &str) -> Vec<String> {
    let plain = strip_wiki_markup(value).replace("\n*", " & ");
    plain
        .split(['&', ','])
        .map(str::trim)
        .filter(|person| !person.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn strip_wiki_markup(value: &str) -> String {
    let mut result = value.to_string();
    while let Some(start) = result.find("[[") {
        let Some(relative_end) = result[start..].find("]]") else {
            break;
        };
        let end = start + relative_end;
        let inner = &result[start + 2..end];
        let display = inner.split('|').next_back().unwrap_or(inner).to_string();
        result.replace_range(start..end + 2, &display);
    }
    result
        .replace("'''", "")
        .replace("''", "")
        .replace("<br>", "\n")
        .replace("</br>", "\n")
}

fn parse_part_position(value: &str) -> (Option<u32>, Option<u32>) {
    let Some((number, total)) = value.trim().split_once('/') else {
        return (None, None);
    };
    let Ok(number) = number.trim().parse::<u32>() else {
        return (None, None);
    };
    let Ok(total) = total.trim().parse::<u32>() else {
        return (None, None);
    };
    if number > 0 && number <= total {
        (Some(number), Some(total))
    } else {
        (None, None)
    }
}

fn parse_german_date(value: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(value.trim(), "%d.%m.%Y").ok()
}

fn extract_cover_reference(
    json: &serde_json::Value,
    code: &str,
) -> Result<Option<CoverReference>, AdapterError> {
    validate_mediawiki_response(json)?;
    let pages = &json["query"]["pages"];
    let candidates = if let Some(pages) = pages.as_array() {
        pages
            .iter()
            .filter(|page| {
                page["title"]
                    .as_str()
                    .is_some_and(|title| is_cover_title(title, code))
            })
            .collect::<Vec<_>>()
    } else if let Some(pages) = pages.as_object() {
        pages
            .values()
            .filter(|page| {
                page["title"]
                    .as_str()
                    .is_some_and(|title| is_cover_title(title, code))
            })
            .collect::<Vec<_>>()
    } else {
        return Ok(None);
    };
    if candidates.is_empty() {
        return Ok(None);
    }
    if candidates.len() > 1 {
        return Err(AdapterError::Parse(format!(
            "{code} has multiple canonical cover candidates"
        )));
    }
    cover_reference_from_page(candidates[0]).map(Some)
}

fn is_cover_title(title: &str, code: &str) -> bool {
    let file_name = title.rsplit(':').next().unwrap_or(title);
    let stem = file_name
        .rsplit_once('.')
        .map_or(file_name, |(stem, _extension)| stem);
    let normalized = stem
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>();
    normalized.eq_ignore_ascii_case(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OVERVIEW_FIXTURE: &str = include_str!("../../tests/fixtures/john_sinclair/overview.wiki");

    #[test]
    fn parse_overview_uses_canonical_number_and_extracts_metadata() {
        let summaries = JohnSinclairAdapter::parse_overview(OVERVIEW_FIXTURE).unwrap();
        assert_eq!(summaries.len(), 7);
        let first = &summaries[0];
        assert_eq!(first.issue_number, 1);
        assert_eq!(first.title, "Im Nachtclub der Vampire");
        assert_eq!(first.authors, vec!["Jason Dark"]);
        assert_eq!(first.cover_artists, vec!["Vicente Ballestar"]);
        assert_eq!(
            first.published_at,
            Some(NaiveDate::from_ymd_opt(1978, 1, 17).unwrap())
        );
        assert_eq!(summaries[3].issue_number, 689);
        assert_eq!(summaries[4].issue_number, 2391);
    }

    #[test]
    fn parse_overview_extracts_optional_part_position() {
        let summaries = JohnSinclairAdapter::parse_overview(OVERVIEW_FIXTURE).unwrap();
        let issue = summaries
            .iter()
            .find(|summary| summary.issue_number == 11)
            .unwrap();
        assert_eq!((issue.part_number, issue.part_total), (Some(1), Some(2)));
        assert_eq!(
            (summaries[0].part_number, summaries[0].part_total),
            (None, None)
        );
    }

    #[test]
    fn parse_overview_accepts_supported_title_separators_including_issue_689() {
        let fixture = "\
| 688 || [[JS 0688 - Der Kult|Der Kult]] || [[Jason Dark]] || || || 09.09.1991\n\
| 689 || [[JS 0689 – Draculas Blutuhr|Draculas Blutuhr]] || [[Jason Dark]] || || || 16.09.1991\n\
| 690 || [[JS 0690 — Leilas Totenzauber|Leilas Totenzauber]] || [[Jason Dark]] || || || 23.09.1991
| 691 || [[JS 0691 – Das Auge des Dämons]] || [[Jason Dark]] || || || 30.09.1991";
        let summaries = JohnSinclairAdapter::parse_overview(fixture).unwrap();

        assert_eq!(
            summaries
                .iter()
                .map(|summary| (summary.issue_number, summary.title.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (688, "Der Kult"),
                (689, "Draculas Blutuhr"),
                (690, "Leilas Totenzauber"),
                (691, "Das Auge des Dämons")
            ]
        );
    }

    #[test]
    fn parse_overview_rejects_a_number_mismatch() {
        let invalid = "| 689 || [[JS 0690 – Draculas Blutuhr|Draculas Blutuhr]] || [[Jason Dark]] || || || 16.09.1991";
        assert!(matches!(
            JohnSinclairAdapter::parse_overview(invalid),
            Err(AdapterError::Parse(message)) if message.contains("differs from canonical")
        ));
    }

    #[test]
    fn parse_overview_repairs_a_duplicate_display_number_in_a_canonical_sequence() {
        let fixture = "\
| 2290 || [[JS 2290 - Die Töchter des Kain|Die Töchter des Kain]] || [[Ian Rolf Hill]] || || || 31.05.2022\n\
| 2292 || [[JS 2291 - Aibons Monsterwölfe|Aibons Monsterwölfe]] || [[Rafael Marques]] || [[Warm_Tail]] || || 07.06.2022\n\
| 2292 || [[JS 2292 - Der tanzende Tod|Der tanzende Tod]] || [[Jason Dark]] || || || 14.06.2022";

        let summaries = JohnSinclairAdapter::parse_overview(fixture).unwrap();

        assert_eq!(
            summaries
                .iter()
                .map(|summary| (summary.issue_number, summary.title.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (2290, "Die Töchter des Kain"),
                (2291, "Aibons Monsterwölfe"),
                (2292, "Der tanzende Tod")
            ]
        );
    }

    #[test]
    fn parse_overview_rejects_a_display_typo_without_a_matching_canonical_successor() {
        let invalid = "\
| 2290 || [[JS 2290 - Die Töchter des Kain|Die Töchter des Kain]] || [[Ian Rolf Hill]] || || || 31.05.2022\n\
| 2292 || [[JS 2291 - Aibons Monsterwölfe|Aibons Monsterwölfe]] || [[Rafael Marques]] || [[Warm_Tail]] || || 07.06.2022\n\
| 2293 || [[JS 2292 - Der tanzende Tod|Der tanzende Tod]] || [[Jason Dark]] || || || 14.06.2022";

        assert!(matches!(
            JohnSinclairAdapter::parse_overview(invalid),
            Err(AdapterError::Parse(message)) if message.contains("differs from canonical")
        ));
    }

    #[test]
    fn parse_overview_rejects_duplicate_canonical_numbers() {
        let duplicated = format!(
            "{OVERVIEW_FIXTURE}\n{}",
            OVERVIEW_FIXTURE.lines().next().unwrap_or("")
        );
        // The fixture starts with a blank line, so append an explicit duplicate instead.
        let duplicated = format!(
            "{duplicated}\n| 1 || [[JS 0001 - Im Nachtclub der Vampire|Duplicate]] || [[Jason Dark]] || || ||"
        );
        assert!(matches!(
            JohnSinclairAdapter::parse_overview(&duplicated),
            Err(AdapterError::Parse(message)) if message.contains("Duplicate canonical")
        ));
    }

    #[test]
    fn parse_overview_rejects_rows_without_canonical_link() {
        for invalid in [
            "| 1",
            "| 1 || Im Nachtclub der Vampire",
            "| 1 || Im Nachtclub der Vampire || Jason Dark || || || 17.01.1978",
        ] {
            assert!(matches!(
                JohnSinclairAdapter::parse_overview(invalid),
                Err(AdapterError::Parse(message)) if message.contains("no canonical")
            ));
        }
    }

    #[test]
    fn overview_keeps_real_source_rows_without_optional_trailing_columns() {
        let summaries = JohnSinclairAdapter::parse_overview(include_str!(
            "../../tests/fixtures/john_sinclair/short-rows.wiki"
        ))
        .unwrap();
        assert_eq!(
            summaries
                .iter()
                .map(|row| row.issue_number)
                .collect::<Vec<_>>(),
            [204, 1992, 2005, 2006, 2041]
        );
        for summary in summaries {
            assert_ne!(summary.title, "");
            assert_ne!(summary.authors, [] as [String; 0]);
            assert_eq!(summary.cover_artists, [] as [String; 0]);
            assert_eq!(summary.published_at, None);
            let issue = map_issue_details(summary, "|Erscheinungsdatum || 17.01.1978").unwrap();
            assert_eq!(issue.published_at, NaiveDate::from_ymd_opt(1978, 1, 17));
        }
    }

    #[test]
    fn overview_accepts_each_optional_column_boundary_and_defers_to_details() {
        let columns = [
            "2",
            "[[JS 0002 - Example|Example]]",
            "[[Author]]",
            "Artist",
            "1/2",
            "17.01.1978",
        ];
        for count in 2..=columns.len() {
            let row = format!("| {}", columns[..count].join(" || "));
            let summary = JohnSinclairAdapter::parse_overview(&row).unwrap().remove(0);
            assert_eq!(summary.authors.is_empty(), count < 3);
            assert_eq!(summary.cover_artists.is_empty(), count < 4);
            assert_eq!(summary.part_number.is_none(), count < 5);
            assert_eq!(summary.published_at.is_none(), count < 6);
            let issue = map_issue_details(summary, "|Autoren || [[Detail Author]]").unwrap();
            assert_eq!(issue.authors, ["Detail Author"]);
        }
    }

    #[test]
    fn parse_overview_rejects_empty_input() {
        assert!(matches!(
            JohnSinclairAdapter::parse_overview("no table"),
            Err(AdapterError::Parse(message)) if message.contains("No John Sinclair")
        ));
    }

    #[test]
    fn parse_part_position_is_optional_and_validated() {
        assert_eq!(parse_part_position("1/3"), (Some(1), Some(3)));
        assert_eq!(parse_part_position(" 2 / 3 "), (Some(2), Some(3)));
        for invalid in ["", "1", "0/2", "3/2", "x/y"] {
            assert_eq!(parse_part_position(invalid), (None, None));
        }
    }

    #[test]
    fn parse_people_handles_links_multiple_authors_and_plain_credits() {
        assert_eq!(
            parse_people("[[Michaela Froelian]] & [[Logan Dee]]"),
            vec!["Michaela Froelian", "Logan Dee"]
        );
        assert_eq!(
            parse_people("Team Bastei mit KI"),
            vec!["Team Bastei mit KI"]
        );
        assert_eq!(parse_people(""), [] as [std::string::String; 0]);
    }

    #[test]
    fn parse_infobox_fields_keeps_multiline_values() {
        let fixture = include_str!("../../tests/fixtures/john_sinclair/detail.wiki");
        let fields = parse_infobox_fields(fixture);
        assert_eq!(
            fields.get("Autoren"),
            Some(&"[[Ian Rolf Hill]]".to_string())
        );
        assert_eq!(fields.get("Teil"), Some(&"4/4".to_string()));
        assert_eq!(
            fields.get("Besonderes"),
            Some(&"[[Metatron]] wird vernichtet.\nDie Engel werden erweckt.".to_string())
        );
    }

    #[test]
    fn cover_is_selected_by_issue_specific_file_title() {
        let cover = serde_json::json!({
            "query": { "pages": {
                "1": {
                    "title": "Datei:Gruselroman-Wiki Logo.png",
                    "imageinfo": [{
                        "url": "https://example.test/logo.png",
                        "sha1": "1111111111111111111111111111111111111111",
                        "timestamp": "2026-08-14T12:00:00Z"
                    }]
                },
                "2": {
                    "title": "Datei:JS 2391.jpg",
                    "imageinfo": [{
                        "url": "https://example.test/cover.jpg",
                        "sha1": "2222222222222222222222222222222222222222",
                        "timestamp": "2026-08-14T12:00:00Z"
                    }]
                },
                "3": {
                    "title": "Datei:JS 2392.jpg",
                    "imageinfo": [{
                        "url": "https://example.test/other-cover.jpg",
                        "sha1": "3333333333333333333333333333333333333333",
                        "timestamp": "2026-08-14T12:00:00Z"
                    }]
                }
            } }
        });
        assert_eq!(
            extract_cover_reference(&cover, "JS2391")
                .unwrap()
                .unwrap()
                .download_url,
            "https://example.test/cover.jpg"
        );
        assert_eq!(
            extract_cover_reference(
                &serde_json::json!({ "query": { "pages": {
                    "1": {
                        "title": "Datei:Gruselroman-Wiki Logo.png",
                        "imageinfo": [{
                            "url": "https://example.test/logo.png",
                            "sha1": "1111111111111111111111111111111111111111",
                            "timestamp": "2026-08-14T12:00:00Z"
                        }]
                    }
                } } }),
                "JS2391",
            )
            .unwrap(),
            None
        );
        let ambiguous = serde_json::json!({ "query": { "pages": [
            { "title": "Datei:GK 066.jpg" }, { "title": "Datei:Gk066.png" }
        ] } });
        assert!(matches!(
            extract_cover_reference(&ambiguous, "GK066"),
            Err(AdapterError::Parse(message))
                if message == "GK066 has multiple canonical cover candidates"
        ));
    }

    #[test]
    fn cover_title_matching_normalizes_historical_file_names() {
        assert!(is_cover_title("Datei:Js0001.jpg", "JS0001"));
        assert!(is_cover_title("Datei:JS 2391.jpg", "JS2391"));
        assert!(!is_cover_title("Datei:JS 2392.jpg", "JS2391"));
        assert!(!is_cover_title("Datei:Logo.png", "JS2391"));
        assert!(is_cover_title("Datei:Gk001.jpg", "GK001"));
        assert!(is_cover_title("Datei:GK 066.jpg", "GK066"));
        // The second series of that name uses the same numbers.
        assert!(!is_cover_title("Datei:GKN 066.jpg", "GK066"));
    }

    #[test]
    fn adapter_metadata_and_identity_match_mvp_series() {
        let adapter = JohnSinclairAdapter::new().unwrap();
        assert_eq!(adapter.name(), "john-sinclair");
        assert_eq!(adapter.display_name(), "Geisterjäger John Sinclair");
        assert_eq!(adapter.version(), "0.4");
        assert_eq!(adapter.delay, Duration::from_millis(DEFAULT_DELAY_MS));
        let descriptor = adapter.source_descriptor();
        assert_eq!(descriptor.source_key, "gruselroman-wiki");
        assert_eq!(descriptor.series_record_id, "JS_Romanhefte");
        assert_eq!(descriptor.allowed_host, "www.gruselroman-wiki.de");
    }

    #[tokio::test]
    async fn metadata_is_for_first_regular_series() {
        let adapter = JohnSinclairAdapter::new().unwrap();
        let metadata = adapter.fetch_series_metadata().await.unwrap();
        assert_eq!(metadata.slug, "john-sinclair");
        assert_eq!(metadata.publisher.as_deref(), Some("Bastei Lübbe"));
        assert_eq!(metadata.frequency.as_deref(), Some("wöchentlich"));
        assert_eq!(metadata.status, SeriesStatus::Running);
        assert_eq!(metadata.source.source_key, "gruselroman-wiki");
    }

    #[test]
    fn reference_issues_map_to_expected_metadata_and_provenance() {
        const REFERENCE_OVERVIEW: &str =
            include_str!("../../tests/fixtures/john_sinclair/reference-overview.wiki");
        let summaries = JohnSinclairAdapter::parse_overview(REFERENCE_OVERVIEW).unwrap();
        let fixtures = [
            (
                1,
                include_str!("../../tests/fixtures/john_sinclair/js0001.wiki"),
            ),
            (
                1000,
                include_str!("../../tests/fixtures/john_sinclair/js1000.wiki"),
            ),
            (
                2303,
                include_str!("../../tests/fixtures/john_sinclair/js2303.wiki"),
            ),
        ];
        let adapter = JohnSinclairAdapter::new().unwrap();
        let references = adapter.reference_records();
        assert_eq!(references.len(), fixtures.len());

        for reference in references {
            let fixture = fixtures
                .iter()
                .find_map(|(number, fixture)| {
                    (*number == reference.issue_number).then_some(*fixture)
                })
                .expect("every pinned record must have a local fixture");
            let summary = summaries
                .iter()
                .find(|summary| summary.issue_number == reference.issue_number)
                .unwrap()
                .clone();
            let issue = map_issue_details(summary, fixture).unwrap();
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
            assert_eq!(issue.source.source_key, "gruselroman-wiki");
            assert!(
                issue
                    .source
                    .source_record_id
                    .starts_with(&format!("JS {:04}", reference.issue_number))
            );
        }
    }

    #[test]
    fn publication_dates_normalize_wiki_markup_in_overview_and_details() {
        let expected = NaiveDate::from_ymd_opt(1978, 1, 17);
        for value in [
            "17.01.1978",
            "[[17.01.1978]]",
            "[[Publication date|17.01.1978]]",
            "'''17.01.1978'''",
            "''[[Publication date|17.01.1978]]''",
            "  [[17.01.1978]]  ",
        ] {
            let overview = format!(
                "|1 || [[JS 0001 - Example|Example]] || [[Author]] || Artist || || {value}"
            );
            let summary = JohnSinclairAdapter::parse_overview(&overview)
                .unwrap()
                .remove(0);
            assert_eq!(summary.published_at, expected, "overview: {value}");
            assert_eq!(
                map_issue_details(summary.clone(), "").unwrap().published_at,
                expected,
                "overview fallback: {value}"
            );
            let without_fallback = IssueSummary {
                published_at: None,
                ..summary
            };
            let details = format!("|Erscheinungsdatum || {value}");
            assert_eq!(
                map_issue_details(without_fallback, &details)
                    .unwrap()
                    .published_at,
                expected,
                "details: {value}"
            );
        }
    }

    #[test]
    fn publication_dates_validate_overview_and_details_without_losing_the_fallback() {
        let overview =
            "|1 || [[JS 0001 - Example|Example]] || [[Author]] || Artist || || 17.01.1978";
        let summary = JohnSinclairAdapter::parse_overview(overview)
            .unwrap()
            .remove(0);
        assert_eq!(
            map_issue_details(summary.clone(), "").unwrap().published_at,
            summary.published_at
        );
        for value in [
            "31.02.2024",
            "[[31.02.2024]]",
            "[[Date|29.02.1982]]",
            "'''invalid'''",
        ] {
            assert!(matches!(
                map_issue_details(summary.clone(), &format!("|Erscheinungsdatum || {value}")),
                Err(AdapterError::Parse(_))
            ));
            assert!(matches!(
                JohnSinclairAdapter::parse_overview(&overview.replace("17.01.1978", value)),
                Err(AdapterError::Parse(_))
            ));
        }
        for value in [
            "",
            "?",
            "??????",
            "unbekannt",
            "[[?]]",
            "[[Date|unbekannt]]",
            "''??????''",
        ] {
            let without_date =
                JohnSinclairAdapter::parse_overview(&overview.replace("17.01.1978", value))
                    .unwrap()
                    .remove(0);
            assert_eq!(without_date.published_at, None, "overview: {value}");
            assert_eq!(
                map_issue_details(without_date, "").unwrap().published_at,
                None
            );
            assert_eq!(
                map_issue_details(summary.clone(), &format!("|Erscheinungsdatum || {value}"))
                    .unwrap()
                    .published_at,
                summary.published_at,
                "detail fallback: {value}"
            );
        }
    }

    #[test]
    fn fixed_today_supports_deterministic_publication_filtering() {
        let today = NaiveDate::from_ymd_opt(2026, 8, 8).unwrap();
        let adapter = JohnSinclairAdapter::new().unwrap().with_today(today);
        assert_eq!(adapter.today(), today);
    }

    #[test]
    fn publication_filter_keeps_unknown_and_published_but_excludes_future_issues() {
        let summaries = JohnSinclairAdapter::parse_overview(OVERVIEW_FIXTURE).unwrap();
        let published = JohnSinclairAdapter::filter_published(
            summaries,
            NaiveDate::from_ymd_opt(2026, 8, 8).unwrap(),
        );
        let numbers: Vec<u32> = published
            .into_iter()
            .map(|summary| summary.issue_number)
            .collect();
        assert!(
            numbers.contains(&11),
            "unknown historical date must be kept"
        );
        assert!(
            numbers.contains(&2509),
            "issue published today must be kept"
        );
        assert!(!numbers.contains(&2510), "future issue must be excluded");
    }

    #[test]
    fn with_delay_overrides_default() {
        let adapter = JohnSinclairAdapter::new()
            .unwrap()
            .with_delay(Duration::from_millis(1));
        assert_eq!(adapter.delay, Duration::from_millis(1));
    }
}
