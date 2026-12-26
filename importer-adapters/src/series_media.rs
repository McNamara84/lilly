//! Publisher names and brand assets of the supported series.
//!
//! `docs/media-permissions.md` documents which covers and logos the project may show.

/// Publisher name shared by every series published by Bastei.
pub(crate) const BASTEI_LUEBBE: &str = "Bastei Lübbe";

/// Background on which a logo stays legible, independent of the application theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogoBackdrop {
    Dark,
    Light,
}

/// A reviewed logo stored below `frontend/static` on a 640×256 pixel canvas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeriesLogo {
    pub series_slug: &'static str,
    /// Path on LILLY's own origin; the source is never contacted at runtime.
    pub asset_path: &'static str,
    /// Original file, kept for maintainers and never sent to clients.
    pub source_url: &'static str,
    pub backdrop: LogoBackdrop,
    /// Edition or period shown by the logo when the series has used several.
    pub variant: Option<&'static str>,
}

pub const SERIES_LOGOS: &[SeriesLogo] = &[
    SeriesLogo {
        series_slug: "john-sinclair",
        asset_path: "/series-logos/john-sinclair.webp",
        source_url: "https://www.gruselroman-wiki.de/images/a/a7/JS-logo.png",
        backdrop: LogoBackdrop::Dark,
        variant: Some("1. Auflage"),
    },
    SeriesLogo {
        series_slug: "maddrax",
        asset_path: "/series-logos/maddrax.webp",
        source_url: "https://de.maddraxikon.com/images/c/ce/LogoMX13.png",
        backdrop: LogoBackdrop::Dark,
        variant: None,
    },
];

#[must_use]
pub fn series_logo(series_slug: &str) -> Option<&'static SeriesLogo> {
    SERIES_LOGOS
        .iter()
        .find(|logo| logo.series_slug == series_slug)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::{Path, PathBuf};

    use super::*;

    fn repository_path(relative: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(relative)
    }

    /// Table rows of one section in the central permission document.
    fn documented_rows(heading: &str) -> Vec<String> {
        let document = std::fs::read_to_string(repository_path("docs/media-permissions.md"))
            .expect("the permission document must exist");
        document
            .lines()
            .skip_while(|line| *line != heading)
            .skip(1)
            .take_while(|line| !line.starts_with("## "))
            .filter(|line| line.starts_with('|'))
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn logos_are_looked_up_by_series_slug() {
        assert_eq!(
            series_logo("maddrax").map(|logo| logo.asset_path),
            Some("/series-logos/maddrax.webp")
        );
        assert_eq!(series_logo("unknown-series"), None);
    }

    #[test]
    fn every_logo_is_unique_documented_and_stored_on_the_shared_canvas() {
        let documented = documented_rows("## Serienlogos");
        let mut slugs = BTreeSet::new();
        for logo in SERIES_LOGOS {
            assert!(slugs.insert(logo.series_slug), "duplicate logo entry");
            assert!(logo.source_url.starts_with("https://"));
            assert!(
                documented
                    .iter()
                    .any(|row| row.contains(&format!("`{}`", logo.series_slug))
                        && row.contains(logo.source_url)),
                "{} is missing from the logo documentation",
                logo.series_slug
            );

            let file = repository_path("frontend/static").join(&logo.asset_path[1..]);
            let bytes = std::fs::read(&file).expect("the logo file must exist");
            let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP)
                .expect("the logo must be a valid WebP image");
            assert_eq!((image.width(), image.height()), (640, 256), "{file:?}");
        }
    }

    #[tokio::test]
    async fn permitted_covers_belong_to_documented_series_and_publishers() {
        let documented = documented_rows("## Referenzcover");
        let registry = crate::builtin_registry().unwrap();
        for (name, ..) in registry.list() {
            let adapter = registry.get(name).unwrap();
            if !adapter.covers_permitted() {
                continue;
            }
            let series = adapter.fetch_series_metadata().await.unwrap();
            let publisher = series
                .publisher
                .expect("a permitted series names its publisher");
            assert!(
                documented
                    .iter()
                    .any(|row| row.contains(&format!("`{}`", series.slug))
                        && row.contains(&publisher)),
                "covers of {} are not documented",
                series.slug
            );
        }
    }
}
