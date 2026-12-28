//! The second to fifth editions of the regular John Sinclair series (DI-043).
//!
//! `docs/john-sinclair-editions.md` lists the printed issues that confirm these rules.

use lilly_importer_core::{
    AdapterError, EditionException, EditionNovel, EditionPlan, EditionSection, NovelData,
    SourceReference,
};

use super::{
    SOURCE_DESCRIPTOR, WikiPage, page_url, parse_infobox_fields, parse_notes, parse_people,
    title_after_number,
};

const EDITIONS_URL: &str =
    "https://www.gruselroman-wiki.de/index.php?title=JS_Die_verschiedenen_Auflagen";
const REPLACEMENTS_URL: &str = "https://www.gruselroman-wiki.de/index.php?title=JS-Ersatz-Romane";
const REPLACEMENTS_PAGE: &str = "JS-Ersatz-Romane";

/// The novels about John Sinclair in the series "Gespenster-Krimi", in order of publication.
///
/// The first edition lacks them, all later ones start with them: the place in this list is the
/// issue number there. The full page titles are necessary because the wiki uses the same numbers
/// for a second series of that name from 2018. They also identify the novels, so they stay as they
/// are when the wiki renames a page. The pages also count the novels, but 28 of these positions
/// differ from the printed numbers.
const GESPENSTER_KRIMI_PAGES: [&str; 50] = [
    "GK 001 - Die Nacht des Hexers",
    "GK 010 - Mörder aus dem Totenreich",
    "GK 017 - Dr. Satanos",
    "GK 025 - Das Leichenhaus der Lady L.",
    "GK 031 - Sakuro, der Dämon",
    "GK 034 - Friedhof der Vampire",
    "GK 038 - Die Tochter der Hölle",
    "GK 042 - Das Rätsel der gläsernen Särge",
    "GK 049 - Dämonos",
    "GK 057 - Die Bräute des Vampirs",
    "GK 061 - Der Gnom mit den Krallenhänden",
    "GK 066 - Die teuflischen Schädel",
    "GK 070 - Die Armee der Unsichtbaren",
    "GK 074 - Die Insel der Skelette",
    "GK 077 - Der Blutgraf",
    "GK 080 - Das Höllenheer",
    "GK 085 - Amoklauf der Mumie",
    "GK 089 – Horrorfest am Galgenhügel",
    "GK 094 - Doktor Tod",
    "GK 098 - Bruderschaft des Satans",
    "GK 100 - Der See des Schreckens",
    "GK 105 - In Satans Diensten",
    "GK 110 - Hochzeit der Vampire",
    "GK 113 - Doktor Tods Höllenfahrt",
    "GK 117 - Wenn der Werwolf heult...",
    "GK 120 - Die Geisterhöhle",
    "GK 122 - Der Fluch aus dem Dschungel",
    "GK 125 - Der Hexenclub",
    "GK 129 - Das Phantom von Soho",
    "GK 134 - Die Drachenburg",
    "GK 137 - Das Todeskabinett",
    "GK 141 - Irrfahrt ins Jenseits",
    "GK 144 - Die Todesgondel",
    "GK 148 - Der Voodoo-Mörder",
    "GK 153 - Die Rache der roten Hexe",
    "GK 157 - Zirkus Luzifer",
    "GK 160 - Die Totenkopf-Gang",
    "GK 163 - Der Unheimliche von Dartmoor",
    "GK 168 - Die Nacht des Schwarzen Drachen",
    "GK 172 - Die Killerpuppen",
    "GK 176 - Der Alptraumfriedhof",
    "GK 180 - Der schwarze Würger",
    "GK 183 - Das Hochhaus der Dämonen",
    "GK 188 - Der Hexer mit der Flammenpeitsche",
    "GK 196 - Die Spinnen-Königin",
    "GK 200 - Das Todeskarussell",
    "GK 202 - Der Fluch der schwarzen Hand",
    "GK 205 - Flugvampire greifen an",
    "GK 208 - Im Haus des Schreckens",
    "GK 215 - Die Rache des Kreuzritters",
];

const GESPENSTER_KRIMI: EditionSection = EditionSection {
    first_number: 1,
    last_number: 50,
    first_novel: EditionNovel::Additional(1),
    novels_per_issue: 1,
    exceptions: &[],
};

/// Issue 51 of every later edition is issue 1 of the first one.
const fn reprints(last_number: u32, exceptions: &'static [EditionException]) -> EditionSection {
    EditionSection {
        first_number: 51,
        last_number,
        first_novel: EditionNovel::Main(1),
        novels_per_issue: 1,
        exceptions,
    }
}

/// Jason Dark replaced seven novels of other authors from the fourth edition on. The number of a
/// new novel is the one of its issue, which is the same in both editions.
const REPLACEMENTS: [EditionException; 7] = [
    replacement::<58>(),
    replacement::<60>(),
    replacement::<65>(),
    replacement::<70>(),
    replacement::<72>(),
    replacement::<75>(),
    replacement::<78>(),
];

const fn replacement<const NUMBER: u32>() -> EditionException {
    EditionException {
        number: NUMBER,
        novels: const { &[EditionNovel::Additional(NUMBER)] },
        source: REPLACEMENTS_URL,
    }
}

pub(super) const EDITIONS: [EditionPlan; 4] = [
    EditionPlan {
        key: "2",
        name: "2. Auflage",
        identification: Some("grüner Rand, ab Band 500 schwarzer Rand mit Aufdruck „2. Auflage“"),
        source_url: EDITIONS_URL,
        sections: &[
            GESPENSTER_KRIMI,
            reprints(749, &[]),
            // 38 issues with two novels and two numbers each. Issues 826 to 870 belong to
            // "John Sinclair Spezial" with other stories.
            EditionSection {
                first_number: 750,
                last_number: 825,
                first_novel: EditionNovel::Main(700),
                novels_per_issue: 2,
                exceptions: &[],
            },
        ],
    },
    EditionPlan {
        key: "3",
        name: "3. Auflage",
        identification: Some("blauer Rand"),
        source_url: EDITIONS_URL,
        sections: &[GESPENSTER_KRIMI, reprints(448, &[])],
    },
    EditionPlan {
        key: "4",
        name: "4. Auflage",
        identification: Some("weinroter Rand"),
        source_url: EDITIONS_URL,
        sections: &[GESPENSTER_KRIMI, reprints(218, &REPLACEMENTS)],
    },
    EditionPlan {
        key: "5",
        name: "5. Auflage",
        identification: Some("Taschenheft mit Aufdruck „Sammler Edition“"),
        source_url: EDITIONS_URL,
        sections: &[GESPENSTER_KRIMI, reprints(140, &REPLACEMENTS)],
    },
];

/// Page of the wiki that describes a novel the first edition lacks.
pub(super) fn additional_novel_page(number: u32) -> Result<&'static str, AdapterError> {
    if REPLACEMENTS.iter().any(|issue| issue.number == number) {
        return Ok(REPLACEMENTS_PAGE);
    }
    gespenster_krimi_page(number)
        .ok_or_else(|| AdapterError::NotFound(format!("Additional novel {number}")))
}

fn gespenster_krimi_page(number: u32) -> Option<&'static str> {
    let index = usize::try_from(number).ok()?.checked_sub(1)?;
    GESPENSTER_KRIMI_PAGES.get(index).copied()
}

/// The issue of "Gespenster-Krimi" in which an additional novel appeared first, with its page.
/// The replacement novels have none.
pub(super) fn gespenster_krimi_issue(number: u32) -> Option<(u32, &'static str)> {
    let page = gespenster_krimi_page(number)?;
    let issue_number = page.split_whitespace().nth(1)?.parse().ok()?;
    Some((issue_number, page))
}

pub(super) fn map_additional_novel(
    number: u32,
    page: &WikiPage,
) -> Result<NovelData, AdapterError> {
    match gespenster_krimi_issue(number) {
        Some((issue_number, known_title)) => map_gespenster_krimi(issue_number, known_title, page),
        None => map_replacement(number, page),
    }
}

fn map_gespenster_krimi(
    issue_number: u32,
    known_title: &'static str,
    page: &WikiPage,
) -> Result<NovelData, AdapterError> {
    let label = |title: &str| {
        title
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ")
    };
    if label(&page.title) != label(known_title) {
        return Err(AdapterError::Parse(format!(
            "'{known_title}' leads to '{}'",
            page.title
        )));
    }
    let fields = parse_infobox_fields(&page.wikitext);
    let mut notes = fields
        .get("Besonderes")
        .map_or_default(|value| parse_notes(value));
    notes.retain(|note| !note.contains("Band mit Geisterjäger John Sinclair"));
    Ok(NovelData {
        title: title_after_number(&page.title).to_string(),
        authors: fields
            .get("Autoren")
            .map_or_default(|value| parse_people(value)),
        part_number: None,
        part_total: None,
        cycle: None,
        keywords: Vec::new(),
        notes,
        first_publication: Some(format!("Gespenster-Krimi {issue_number}")),
        source: SourceReference {
            source_key: SOURCE_DESCRIPTOR.source_key.to_string(),
            source_record_id: known_title.to_string(),
            source_url: page_url(known_title),
        },
    })
}

/// The wiki has no pages for the replacement novels, only rows such as
/// `| 1 || replaced novel || author || date || [[JS4E 0058 - Title|Title]] || [[Author]] || date`.
fn map_replacement(number: u32, page: &WikiPage) -> Result<NovelData, AdapterError> {
    let record_id = format!("JS4E {number:04}");
    let link = format!("[[{record_id} ");
    let (title, authors) = page
        .wikitext
        .lines()
        .find_map(|line| {
            let mut columns = line.split("||").map(str::trim);
            let novel = columns.find_map(|column| column.strip_prefix(&link))?;
            let title = novel.split(['|', ']']).next()?;
            Some((
                title_after_number(title),
                columns.next().unwrap_or_default(),
            ))
        })
        .ok_or_else(|| {
            AdapterError::Parse(format!("'{}' does not list {record_id}", page.title))
        })?;
    Ok(NovelData {
        title: title.to_string(),
        authors: parse_people(authors),
        part_number: None,
        part_total: None,
        cycle: None,
        keywords: Vec::new(),
        notes: Vec::new(),
        first_publication: None,
        source: SourceReference {
            source_key: SOURCE_DESCRIPTOR.source_key.to_string(),
            source_record_id: record_id,
            source_url: REPLACEMENTS_URL.to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use lilly_importer_core::EditionNovel::{Additional, Main};
    use lilly_importer_core::{additional_novels, normalize_and_validate_novel};

    use super::*;

    const GK_066: &str = include_str!("../../../tests/fixtures/john_sinclair/gk066.wiki");
    const GK_010: &str = include_str!("../../../tests/fixtures/john_sinclair/gk010.wiki");
    const REPLACEMENT_NOVELS: &str =
        include_str!("../../../tests/fixtures/john_sinclair/replacement-novels.wiki");
    const REPLACED_NUMBERS: [u32; 7] = [58, 60, 65, 70, 72, 75, 78];

    fn edition(key: &str) -> &'static EditionPlan {
        EDITIONS.iter().find(|plan| plan.key == key).unwrap()
    }

    fn novels(key: &str, number: u32) -> Vec<EditionNovel> {
        edition(key)
            .issues()
            .into_iter()
            .find(|issue| issue.numbers().contains(&number))
            .unwrap_or_else(|| panic!("edition {key} lacks issue {number}"))
            .novels
    }

    fn page(title: &str, wikitext: &str) -> WikiPage {
        WikiPage {
            title: title.to_string(),
            wikitext: wikitext.to_string(),
        }
    }

    fn map(number: u32, page: &WikiPage) -> Result<NovelData, AdapterError> {
        map_additional_novel(number, page)
            .and_then(|novel| normalize_and_validate_novel(SOURCE_DESCRIPTOR, novel))
    }

    /// The printed issues behind these cases are in `docs/john-sinclair-editions.md`.
    #[test]
    fn every_edition_contains_the_novels_of_the_printed_issues() {
        for (key, number, expected) in [
            ("2", 1, vec![Additional(1)]),
            ("2", 12, vec![Additional(12)]),
            ("2", 38, vec![Additional(38)]),
            ("2", 50, vec![Additional(50)]),
            ("2", 51, vec![Main(1)]),
            ("2", 58, vec![Main(8)]),
            ("2", 749, vec![Main(699)]),
            ("2", 750, vec![Main(700), Main(701)]),
            ("2", 751, vec![Main(700), Main(701)]),
            ("2", 752, vec![Main(702), Main(703)]),
            ("2", 825, vec![Main(774), Main(775)]),
            ("3", 1, vec![Additional(1)]),
            ("3", 50, vec![Additional(50)]),
            ("3", 51, vec![Main(1)]),
            ("3", 55, vec![Main(5)]),
            ("3", 58, vec![Main(8)]),
            ("3", 448, vec![Main(398)]),
            ("4", 50, vec![Additional(50)]),
            ("4", 51, vec![Main(1)]),
            ("4", 57, vec![Main(7)]),
            ("4", 58, vec![Additional(58)]),
            ("4", 59, vec![Main(9)]),
            ("4", 218, vec![Main(168)]),
            ("5", 50, vec![Additional(50)]),
            ("5", 51, vec![Main(1)]),
            ("5", 58, vec![Additional(58)]),
            ("5", 79, vec![Main(29)]),
            ("5", 140, vec![Main(90)]),
        ] {
            assert_eq!(novels(key, number), expected, "edition {key}, {number}");
        }
    }

    #[test]
    fn the_editions_are_complete_and_free_of_contradictions() {
        let overview = EDITIONS
            .iter()
            .map(|plan| {
                assert_eq!(plan.structure_findings(), []);
                let issues = plan.issues();
                let last = issues.last().unwrap();
                (plan.key, issues.len(), *last.numbers().end())
            })
            .collect::<Vec<_>>();
        assert_eq!(
            overview,
            [
                ("2", 787, 825),
                ("3", 448, 448),
                ("4", 218, 218),
                ("5", 140, 140)
            ]
        );
    }

    #[test]
    fn only_the_fourth_and_fifth_editions_contain_replacement_novels() {
        for (key, expected) in [
            ("2", &[][..]),
            ("3", &[]),
            ("4", &REPLACED_NUMBERS),
            ("5", &REPLACED_NUMBERS),
        ] {
            let replaced = edition(key)
                .issues()
                .into_iter()
                .filter(|issue| issue.number > 50)
                .filter(|issue| matches!(issue.novels[..], [Additional(_)]))
                .map(|issue| {
                    assert_eq!(issue.novels, [Additional(issue.number)]);
                    issue.number
                })
                .collect::<Vec<_>>();
            assert_eq!(replaced, expected, "edition {key}");
        }
    }

    #[test]
    fn every_additional_novel_has_a_page_and_no_other() {
        let expected = (1..=50).chain(REPLACED_NUMBERS).collect::<BTreeSet<_>>();
        assert_eq!(additional_novels(&EDITIONS), expected);
        for number in 0..=100 {
            assert_eq!(
                additional_novel_page(number).is_ok(),
                expected.contains(&number),
                "{number}"
            );
        }
        assert!(matches!(
            additional_novel_page(51),
            Err(AdapterError::NotFound(message)) if message == "Additional novel 51"
        ));
    }

    /// A transposed or repeated line would shift the issues of all four editions.
    #[test]
    fn the_first_fifty_novels_are_in_order_of_publication() {
        let numbers = (1..=50)
            .map(|number| gespenster_krimi_issue(number).unwrap().0)
            .collect::<Vec<_>>();
        assert!(numbers.is_sorted_by(|a, b| a < b), "{numbers:?}");
        assert_eq!((numbers[0], numbers[49]), (1, 215));
        assert_eq!(gespenster_krimi_issue(51), None);
    }

    #[test]
    fn a_novel_from_gespenster_krimi_keeps_its_identity_and_loses_the_wrong_count() {
        let title = "GK 066 - Die teuflischen Schädel";
        let novel = map(12, &page(title, GK_066)).unwrap();
        assert_eq!(novel.title, "Die teuflischen Schädel");
        assert_eq!(novel.authors, ["Jason Dark"]);
        assert_eq!((novel.part_number, novel.part_total), (None, None));
        assert_eq!(novel.notes, [] as [String; 0]);
        assert_eq!(novel.source.source_record_id, title);
        assert_eq!(
            novel.first_publication.as_deref(),
            Some("Gespenster-Krimi 66")
        );
        assert_eq!(
            novel.source.source_url,
            "https://www.gruselroman-wiki.de/index.php?title=GK_066_-_Die_teuflischen_Sch%C3%A4del"
        );

        let with_notes = map(2, &page("GK 010 - Mörder aus dem Totenreich", GK_010)).unwrap();
        assert_eq!(with_notes.title, "Mörder aus dem Totenreich");
        assert_eq!(with_notes.notes, ["* Erster Auftritt von Bill Conolly"]);
    }

    #[test]
    fn a_renamed_page_changes_the_title_only() {
        let renamed = map(12, &page("GK 066 – Die teuflischen Köpfe", GK_066)).unwrap();
        assert_eq!(renamed.title, "Die teuflischen Köpfe");
        assert_eq!(
            renamed.source.source_record_id,
            "GK 066 - Die teuflischen Schädel"
        );
    }

    #[test]
    fn a_page_that_cannot_belong_to_the_novel_is_rejected() {
        for title in [
            "GK 067 - Die teuflischen Schädel",
            "Jason Dark",
            "GK 0660 - X",
        ] {
            assert!(
                matches!(
                    map(12, &page(title, GK_066)),
                    Err(AdapterError::Parse(message)) if message.contains(title)
                ),
                "{title}"
            );
        }
        assert!(matches!(
            map(12, &page("GK 066 - Die teuflischen Schädel", "")),
            Err(AdapterError::Parse(message)) if message.contains("no author")
        ));
    }

    #[test]
    fn the_replacement_novels_are_read_from_their_overview() {
        let overview = page("JS-Ersatz-Romane", REPLACEMENT_NOVELS);
        let titles = REPLACED_NUMBERS.map(|number| {
            let novel = map(number, &overview).unwrap();
            assert_eq!(novel.authors, ["Jason Dark"], "{number}");
            assert_eq!(novel.source.source_record_id, format!("JS4E 00{number}"));
            assert_eq!(novel.source.source_url, REPLACEMENTS_URL);
            // They appeared in the fourth edition first, so no other cover fits.
            assert_eq!(novel.first_publication, None);
            novel.title
        });
        assert_eq!(
            titles,
            [
                "Das Drachenpaar",
                "Die Skelett-Vampire",
                "Grauen in vier Wänden",
                "Voodoo-Liebe",
                "Das Horror-Spielzeug",
                "Der Satanist",
                "Das Gas-Gespenst",
            ]
        );
    }

    #[test]
    fn an_overview_without_the_replacement_novel_is_rejected() {
        let missing = REPLACEMENT_NOVELS.replace("[[JS4E 0058 - Das Drachenpaar|", "[[");
        assert!(matches!(
            map(58, &page("JS-Ersatz-Romane", &missing)),
            Err(AdapterError::Parse(message)) if message.contains("JS4E 0058")
        ));
        let without_author = "| 1 || [[JS 0008 - X|X]] || || || [[JS4E 0058 - Das Drachenpaar]]";
        assert!(matches!(
            map(58, &page("JS-Ersatz-Romane", without_author)),
            Err(AdapterError::Parse(message)) if message.contains("no author")
        ));
    }
}
