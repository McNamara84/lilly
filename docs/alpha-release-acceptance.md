# Abnahme: Alpha-Version 1.0.0a

Stand: 26. Dezember 2026. Zugeordnet zu
[#59](https://github.com/McNamara84/lilly/issues/59),
[#73](https://github.com/McNamara84/lilly/issues/73) und
[#124](https://github.com/McNamara84/lilly/issues/124).
Die Veröffentlichung ist für den 8. Februar 2027 geplant.

## #59 – Betrieb auf einem einzelnen VPS

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| Alle Dienste laufen als Container auf einem Host | `deploy/docker-compose.production.yml` mit `db`, `backend`, `frontend` und `caddy`; [Übersicht im Runbook](server-deployment.md#what-runs-on-the-host). |
| Hintergrundarbeiten und externe Abhängigkeiten | Importe, Zeitplan, Kontolöschung und Datenübertragung laufen im `backend`. Bewusst externe Dienste stehen in derselben Übersicht. |
| Daten liegen außerhalb der Container | Vier benannte Volumes und das Löschprotokoll auf dem Host; geprüft in `scripts/tests/test_single_host.py`. |
| Neustart ohne Datenverlust | `restart: unless-stopped` für alle Dienste, ebenfalls automatisch geprüft. Ergebnisse unten. |
| Konfiguration nicht im Code | `.env.production` und `.deployment.env`, siehe [Runbook](server-deployment.md#first-installation). |
| Mindest- und empfohlene Ausstattung | [Host-Anforderungen](server-deployment.md#host-requirements), Messung unten. |
| Kein Cloud-Dienst eines bestimmten Anbieters nötig | Kernfunktionen brauchen nur den Host. Maildienst und Reverse Proxy sind frei wählbar, Anmeldeanbieter abschaltbar. |
| Architektur und Volumes dokumentiert | [Runbook](server-deployment.md#what-runs-on-the-host) und [Architektur](architecture.md#8-deployment). |

### Neustart und Datenerhalt

- **Neustart des Referenzservers am 26. Dezember 2026:** Der Betreiber hat den Server neu
  gestartet. Von außen war die Seite ab 09:05:18 UTC kurz nicht erreichbar und antwortete dann
  mit 404. Ab 09:05:25 UTC lieferten Startseite, Anmeldung und API wieder 200, der
  Gesundheitstest meldete eine erreichbare Datenbank, und die importierte Serie John Sinclair
  war mit 2529 Heften vorhanden. Zwei weitere Abrufe bis 09:06:08 UTC waren ebenfalls
  erfolgreich.
- **Ersetzen aller Container, lokal:** Nach `docker compose up --force-recreate` waren Nutzer,
  Hefte und Sammlungseinträge vollständig. Die Prüfsumme über alle 201 Mediendateien blieb
  gleich.
- **Nicht geprüft:** Von außen lässt sich nicht erkennen, ob nach dem Neustart des Servers der
  Backup-Zeitplan aktiv ist und private Fotos vorhanden sind. Das kontrolliert der Betreiber mit
  `systemctl status lilly-backup.timer` und einem eigenen Foto.

### Ausstattung

Referenzserver: 8 CPU-Kerne, AMD64, 16 GiB RAM, 512 GiB Speicherplatz.

Gemessen wurde am 26. Dezember 2026 mit `docker stats` auf einem lokalen Stack mit den
Testdaten der Browsertests, also mit einer kleinen Datenbank und ohne laufenden Vollimport:

| Zustand | db | backend | frontend | caddy | Summe |
| --- | --- | --- | --- | --- | --- |
| Nach dem Start | 112 MiB | 30 MiB | 28 MiB | 16 MiB | 186 MiB |
| Höchstwert, 137 Browsertests mit vier parallelen Browsern | 166 MiB | 137 MiB | 87 MiB | 56 MiB | 416 MiB gleichzeitig |

Das Minimum von 4 GB RAM lässt Reserve für Betriebssystem, Docker, Datenbankwachstum und
Bildverarbeitung. Die empfohlenen Werte sind eine Planung mit zusätzlicher Reserve und kein
Messergebnis. Ein Betrieb auf einem Server mit genau der Mindestausstattung wurde nicht
getestet.

## #73 – Neue Serien ohne Änderung am Kern

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| Kern hängt nur vom Vertrag ab | Import, Datenmodell, Speicherung und Verwaltung verwenden `WikiAdapter` und `AdapterRegistry` aus `importer-core`. `scripts/tests/test_import_modules.py` lehnt Seriennamen im Kern ab. |
| Neue Serie über Modul und Konfiguration | Zwei feste Verweise auf die Startserien wurden entfernt: in der Offline-Sammlung und in der Vorgabe des Zeitplans. [Anleitung](adding-import-adapter.md). |
| Quellenspezifisches bleibt im Modul | Parser, Adressen und Feldzuordnung liegen in `importer-adapters`. |
| Passend zu #23 und #29 | Vertrag unverändert; Namen, Version und Serienadresse werden jetzt in der gemeinsamen Vertragsprüfung mitgeprüft. |
| Gemeinsame Vertragstests für jedes Modul | `verify_adapter_contract` für Maddrax, John Sinclair und das Beispielmodul. |
| Ausfall eines Moduls bleibt folgenlos | `an_unavailable_module_does_not_affect_the_others` und `missing_import_modules_only_affect_their_own_schedule`. |
| Beispielmodul in der CI | `importer-adapters/src/adapters/example.rs`: Datenbanktest `example_module_imports_end_to_end_without_other_modules` und Browsertest `admin-import.spec.ts`. |
| Architektur dokumentiert | [Modulgrenzen und Versionierung](architecture.md#64-modulgrenzen-und-versionierung). |

## #124 – Neuigkeiten auf Anmeldung und Dashboard

| Akzeptanzkriterium | Nachweis |
| --- | --- |
| Sichtbar mit und ohne Anmeldung | Dieselbe Komponente `ReleaseNotes` auf `/` und `/login`. |
| Erster Eintrag | „Initiale Alpha-Version“, Version `1.0.0a`, 8. Februar 2027. Bis zu diesem Tag steht dort „geplant für den“, danach „veröffentlicht am“. |
| Datum, Reihenfolge und Datenformat | `frontend/src/lib/changelog.json` ist die einzige Quelle; `changelog.ts` prüft und sortiert die Einträge. |
| Zurückhaltend und aufklappbar | Unterhalb der Anmeldung und der Sammlungsaktionen; Einzelheiten und ältere Versionen sind eingeklappt. |
| Fehlerhafte Daten | Unbrauchbare Einträge entfallen; ohne Einträge erscheint kein Modul. |
| Barrierefreiheit und Darstellung | `frontend/e2e/changelog.spec.ts` prüft Tastatur, Kontraste und Seitenbreite bei 1280 und 320 Pixeln, hell und dunkel. Es gibt keine Animation. |
| Automatische Tests | `frontend/tests/changelog.test.ts` sowie die Tests beider Seiten. |
