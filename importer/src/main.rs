//! Audits whether a source lists a series completely (DI-012).
//!
//! The command reads the live wiki and writes the report as JSON for the tests and as
//! Markdown for people. It needs neither a database nor a running LILLY.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::Context as _;
use chrono::Utc;
use lilly_importer_core::{AdapterRegistry, CompletenessReport, audit_adapter};

const USAGE: &str = "Usage: lilly-importer audit <adapter> [directory]";
const REPORT_DIRECTORY: &str = "docs/import-audits";

#[tokio::main]
async fn main() -> ExitCode {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    match run(&lilly_importer_adapters::builtin_registry(), &arguments).await {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("{error:#}");
            ExitCode::from(2)
        }
    }
}

/// Returns whether the audit passed.
async fn run(registry: &AdapterRegistry, arguments: &[String]) -> anyhow::Result<bool> {
    let (name, directory) = match arguments {
        [command, name] if command == "audit" => (name, Path::new(REPORT_DIRECTORY)),
        [command, name, directory] if command == "audit" => (name, Path::new(directory)),
        _ => anyhow::bail!("{USAGE}"),
    };
    let adapter = registry
        .get(name)
        .with_context(|| format!("Unknown adapter '{name}'. {USAGE}"))?;
    let now = Utc::now();
    let today = now.with_timezone(&chrono_tz::Europe::Berlin).date_naive();
    let report = audit_adapter(adapter, now, today, |done, total| {
        if done % 100 == 0 {
            eprintln!("{done} of {total} issues checked");
        }
    })
    .await?;
    let path = write_report(&report, directory)?;
    println!("{}", report.to_markdown());
    println!("Written to {}", path.display());
    Ok(report.passed)
}

fn write_report(report: &CompletenessReport, directory: &Path) -> anyhow::Result<PathBuf> {
    std::fs::create_dir_all(directory)
        .with_context(|| format!("Cannot create {}", directory.display()))?;
    let path = directory.join(&report.series_slug);
    let json = serde_json::to_string_pretty(report)? + "\n";
    std::fs::write(path.with_extension("json"), json)?;
    let path = path.with_extension("md");
    std::fs::write(&path, report.to_markdown())
        .with_context(|| format!("Cannot write {}", path.display()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arguments(values: &[&str]) -> Vec<String> {
        values.iter().map(ToString::to_string).collect()
    }

    #[tokio::test]
    async fn writes_both_reports_of_a_complete_series() {
        let directory =
            std::env::temp_dir().join(format!("lilly-importer-audit-{}", std::process::id()));
        let registry = lilly_importer_adapters::registry_with_example();
        let passed = run(
            &registry,
            &arguments(&["audit", "e2e-fixture", directory.to_str().unwrap()]),
        )
        .await
        .unwrap();
        assert!(passed);
        let json = std::fs::read_to_string(directory.join("e2e-fixture-series.json")).unwrap();
        let report: CompletenessReport = serde_json::from_str(&json).unwrap();
        assert_eq!(report.published_issues, 4);
        assert_eq!(
            report
                .editions
                .iter()
                .map(|edition| (edition.key.as_str(), edition.issues))
                .collect::<Vec<_>>(),
            [("2", 4), ("3", 2)]
        );
        let text = std::fs::read_to_string(directory.join("e2e-fixture-series.md")).unwrap();
        assert_eq!(text, report.to_markdown());
        assert!(text.contains("## Weitere Auflage: 2. Auflage"));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn explains_wrong_arguments() {
        let registry = lilly_importer_adapters::registry_with_example();
        for (values, message) in [
            (&[][..], USAGE),
            (&["import", "e2e-fixture"], USAGE),
            (&["audit", "unknown"], "Unknown adapter 'unknown'"),
        ] {
            let error = run(&registry, &arguments(values)).await.unwrap_err();
            assert!(error.to_string().contains(message), "{error}");
        }
    }
}
