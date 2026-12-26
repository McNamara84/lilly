# Abnahme: Testabdeckung, CI/CD und Dokumentation

Stand: 26. Dezember 2026. Zugeordnet zu
[#75](https://github.com/McNamara84/lilly/issues/75),
[#76](https://github.com/McNamara84/lilly/issues/76) und
[#77](https://github.com/McNamara84/lilly/issues/77).

Die Regeln stehen im [Entwicklerhandbuch](../CONTRIBUTING.md), der Betrieb im
[Server-Runbook](server-deployment.md). Dieser Bericht hält nur die Nachweise fest.

## #75 – Tests und mindestens 70 % Abdeckung

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| Unit- und Integrationstests für alle Bereiche | Rust-Tests gegen MariaDB, Vitest, Playwright und Skripttests; Übersicht im [Handbuch](../CONTRIBUTING.md#testing). |
| Abdeckung messbar, Ausnahmen dokumentiert | `cargo coverage` und `npm run test:coverage`; Messumfang und Ausnahmen in den [Abdeckungsregeln](../CONTRIBUTING.md#coverage-policy). |
| Mindestens 70 % auf `main` und in Pull Requests | Messwerte unten; `ci.yml` und `main.yml` verwenden dieselben Befehle. |
| Unterschreitung lässt die CI scheitern | Grenzen in `.cargo/config.toml` und `frontend/vitest.config.ts`. Mit testweise erhöhten Grenzen meldeten `vitest --coverage` und `cargo llvm-cov report` jeweils einen Fehler; der Workflow-Schritt gibt ihn weiter. |
| Deterministisch und ohne Live-Dienste | Der vollständige Rust-Lauf bestand mit unerreichbarem HTTPS-Proxy; Wikis, OAuth und E-Mail werden durch Fixtures und lokale Server ersetzt. |
| Referenzdaten aus #19 | `built_in_reference_records_round_trip_through_persistence_idempotently` und die Adapter-Fixtures. |
| Berichte werden aufbewahrt | Artefakte `frontend-test-reports` und `backend-test-reports` (14 Tage), Codecov und Zusammenfassung im Workflow-Lauf. |
| Kritische Pfade sind unabhängig vom Prozentwert getestet | Zuordnung im [Handbuch](../CONTRIBUTING.md#critical-paths). Für das Anfordern der Kontolöschung und die erneute Passwortanmeldung fehlten Tests der API-Routen; sie wurden ergänzt. |

### Messwerte

Gemessen am 26. Dezember 2026 auf dem Stand dieser Änderung.

| Bereich | Tests | Zeilen | Funktionen | Weitere |
| --- | --- | --- | --- | --- |
| Rust-Workspace (Linux, MariaDB 13.1.2) | 494 bestanden | 89,3 % | 86,7 % | Regionen 87,2 % |
| Frontend | 1227 bestanden | 99,6 % | 98,2 % | Anweisungen 98,9 %, Zweige 91,3 % |

Einzelne Rust-Module liegen unter 70 %, vor allem die Routen für Benachrichtigungen und
Administration sowie der Import-Scheduler. Die Grenze gilt für den gesamten Workspace; die
Werte je Datei stehen im Bericht `backend.lcov`. Zwischen zwei Läufen schwankte der
Rust-Wert um wenige Hundertstel Prozentpunkte.

## #76 – CI/CD

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| Prüfungen für Pull Requests und `main` | `ci.yml` und `main.yml` enthalten dieselben Prüfungen; ein Test vergleicht sie. Auf `main` läuft der Leistungstest mit dem vollen Profil. |
| Fehlgeschlagene Prüfung verhindert das Deployment | `build-images` hängt von allen Prüfungen ab, `deploy` von `build-images`; ein Test erkennt fehlende Abhängigkeiten. |
| Unveränderliche Artefakte | Images mit vollständigem Commit-SHA, SBOM und Herkunftsnachweis. Der Server verwendet nur diesen SHA. |
| Deployment nur von einem festgelegten Branch | Nur `main`. Neu: Ein manueller Lauf auf einem anderen Branch veröffentlicht und deployt nicht mehr. Seit dem 26. Dezember 2026 lässt auch die GitHub-Umgebung `production` nur `main` zu. |
| Geheimnisse geschützt | GitHub-Umgebung `production`; Anwendungsgeheimnisse liegen nur auf dem Server. |
| Migration, Start und Prüfung in dokumentierter Reihenfolge | [Ablauf im Runbook](server-deployment.md#routine-deployment). |
| Sicherer Abbruch und Wiederherstellung | Automatischer Rollback, getestet in `scripts/tests/test_deploy_rollback.py` und `scripts/tests/test_restore.py`; [Anleitung](server-deployment.md#rollback). |
| Protokolle und Ergebnisse bleiben erhalten | Testartefakte, Image-Builds und eine Deployment-Zusammenfassung ohne Geheimnisse. |
| Berechtigungen und Freigabe dokumentiert | [Regeln im Runbook](server-deployment.md#deployment-permissions-and-approval). |

## #77 – Dokumentation

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| README | Zweck, Funktionen, Lizenz, Status, Architektur, Einrichtung, Tests und Verweise. Nicht umgesetzte Funktionen sind jetzt als geplant gekennzeichnet. |
| API-Dokumentation | [API-Handbuch](api.md) und generierter [OpenAPI-Vertrag](openapi.json). |
| Entwicklerhandbuch | [CONTRIBUTING.md](../CONTRIBUTING.md). |
| Neue Serienadapter | [Adapter-Anleitung](adding-import-adapter.md) mit Fixture- und Vertragstests. |
| Self-Hosting | [Server-Runbook](server-deployment.md): Installation, Konfiguration, erster Admin, Backup, Restore, Überwachung, Upgrades und neu die Fehlersuche. |
| Befehle und Beispiele geprüft | `scripts/tests/test_repository_docs.py` prüft Verweise, Anker sowie genannte npm- und Python-Skripte. Die CI vergleicht den OpenAPI-Export. Übrige Beispiele werden im Review geprüft. |
| Dokumentation in der Definition of Done | [Definition of Done](../CONTRIBUTING.md#definition-of-done) und Vorlage für Pull Requests. |
| Textformate ohne echte Zugangsdaten | Markdown und JSON im Repository; Beispiele enthalten nur Platzhalter und öffentliche Testwerte. |

## Offene Punkte

Diese Einstellung liegt in GitHub und nicht im Repository. Bis sie gesetzt ist, ist #76 nicht
vollständig abgesichert:

- Regelsatz für `main`: die Prüfung **CI Result** verlangen. Das ist möglich, sobald sie einmal
  gelaufen ist.

Die geänderten Workflows wurden lokal mit `actionlint` und den Skripttests geprüft. Den ersten
Lauf auf GitHub zeigt der Pull Request zu dieser Änderung.
