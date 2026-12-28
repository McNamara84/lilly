# Lokale Vollimport-Abnahme

Diese Abnahme liest echte Wiki-Quellen. Sie ist von reproduzierbaren Fixture-Tests in CI
getrennt und wird mit eigenen Docker-Volumes, Zugangsdaten, Image-Tags und Ports ausgeführt.
Ergebnisse gelten für den protokollierten Quellenstand; laufende Serien können danach wachsen.

## Umgebung vorbereiten

Das Prüfskript benötigt Python ab Version 3.9 und IANA-Zeitzonendaten. Unter Windows
die Python-Abhängigkeit mit `python -m pip install -r scripts/requirements.txt` in der
verwendeten Python-Umgebung installieren. Auf Systemen mit vorhandener IANA-Datenbank
verwendet `zoneinfo` die Betriebssystemdaten ([Python-Dokumentation](https://docs.python.org/3/library/zoneinfo.html#data-sources)).

1. `.env.acceptance.example` nach `.env.acceptance.local` kopieren und alle `CHANGE_ME`-Werte
   ersetzen. Für Datenbankkennwörter URL-taugliche Zufallswerte verwenden und denselben Wert
   in `DATABASE_URL` und `MARIADB_PASSWORD` eintragen. Die lokale Datei ist Git-ignoriert.
2. Die isolierte Umgebung starten:

   ```sh
   docker compose --project-name lilly-mvp-acceptance --env-file .env.acceptance.local -f docker-compose.yml -f docker-compose.acceptance.yml up -d --build --wait
   ```

3. `http://localhost:18080` öffnen, das unter `ADMIN_EMAIL` konfigurierte Konto registrieren
   und die Bestätigungsmail in Mailpit unter `http://localhost:18025` öffnen.
4. Das bestätigte Konto bei Bedarf ausdrücklich hochstufen und anschließend neu anmelden:

   ```sh
   docker compose --project-name lilly-mvp-acceptance --env-file .env.acceptance.local -f docker-compose.yml -f docker-compose.acceptance.yml exec backend ./lilly-backend admin promote --email acceptance@example.test
   ```

Demo-Seeding, E2E-Adapter und Scheduler sind ausgeschaltet. Portbindungen sind auf Loopback
beschränkt. Andere Projekte oder vorhandene Entwicklungsdaten werden nicht verwendet.
Die interaktive API-Dokumentation steht hier unter `/api/v1/docs/` zur Verfügung.

## Erstimport und Wiederholung

1. In der Adminansicht die Adapter `maddrax` und `john-sinclair` starten. Beide dürfen
   parallel laufen, jeweils mit ihren bestehenden Abfragepausen. Laufende Jobs vor
   einem Backend-Neustart beenden lassen.
2. Job-IDs, Start-/Endzeit, vollständige Ergebniszähler, Fehlerphasen und Coverwarnungen
   protokollieren. Quellliste und Prüfliste müssen vollständig zusammenpassen.
3. Alle sechs Referenzhefte prüfen. Fehlende Datumsangaben allein blockieren nicht;
   ungültige vorhandene Daten, fehlende Pflichtmetadaten oder Referenzabweichungen dagegen schon.
   Übersprungene Hefte müssen ein nachweislich zukünftiges Erscheinungsdatum besitzen.
   Befunde der Phase `completeness` zeigen Lücken und Dubletten der Quelle; blockierende
   verhindern die Freigabe.
4. Vor Freigabe mit einem anonymen Browser kontrollieren, dass die Serie nicht im Katalog
   erscheint. Nach erfolgreicher Prüfung aktivieren, begründete Coverwarnungen gegebenenfalls
   ausdrücklich bestätigen und die öffentliche Darstellung prüfen.
   Weitere Auflagen danach unter `/admin/import/{id}` einzeln prüfen und freigeben. Für John Sinclair
   sind das vier, die Stichproben stehen in den [Belegen](john-sinclair-editions.md).
5. Mindestens einen Sammlungsdatensatz pro Serie mit Zustand und Notiz anlegen. Einen
   vollständigen Ausgangssnapshot erzeugen; das Skript fragt Zugangsdaten verdeckt ab:

   ```sh
   python scripts/verify-mvp-imports.py --jobs 1 2 --output acceptance-first.json
   ```

6. Beide Vollimporte wiederholen. Nach Abschluss die tatsächlichen neuen Job-IDs einsetzen:

   ```sh
   python scripts/verify-mvp-imports.py --jobs 3 4 --baseline acceptance-first.json --output acceptance-repeat.json
   ```

Die Dateinamen und Job-IDs sind Beispiele. Snapshots außerhalb von Git bzw. im ignorierten
`.tmp/`-Verzeichnis ablegen. Alternativ zum Prompt sind `LILLY_ACCEPTANCE_EMAIL` und
`LILLY_ACCEPTANCE_PASSWORD` möglich; Passwörter gehören nicht in Befehlsargumente.

Das Prüfskript liest alle Seiten, kontrolliert vollständige Verarbeitung, eindeutige
Heftnummern/IDs, Titel, Autoren, Quellenidentitäten und gültige Datumsangaben. Für die
Veröffentlichungsprüfung gilt wie beim Importer der Kalendertag in `Europe/Berlin`,
einschließlich Sommerzeit. Berichtzeitstempel bleiben in UTC. Bei den beiden Startserien
prüft es die Nummernfolge ab Heft 1; ungeklärte Lücken verhindern die Abnahme
auch dann, wenn alle vom Importer erfassten Ergebniszähler übereinstimmen. Zusätzlich
vergleicht es die sechs fest vorgegebenen Referenzen unabhängig vom Server, prüft den öffentlichen Katalog
und erkennt bei Wiederholung zusätzliche Hefte, geänderte IDs, Metadaten/Cover,
unberechtigt gezählte Aktualisierungen oder veränderte Nutzerdaten
der jeweils ausgewählten Serien.
Weitere Auflagen prüft es einzeln: lückenlose Nummern einschließlich Doppelbänden, je Nummer ein Roman, kein
Roman doppelt, Quelle, fest vorgegebene Bände mit ihren Romanen und beim zweiten Lauf unveränderte Hefte. Eine
nicht freigegebene Auflage erscheint im Bericht mit `published: false`; von ihr prüft es nur die Importergebnisse.
Es startet keine Imports und ändert keine fachlichen Daten. Seine Berichte enthalten
Zähler und SHA-256-Vergleichswerte, keine Zugangsdaten oder Sammlungsnotizen.

Quelländerungen zwischen Läufen können einen Vergleich berechtigt scheitern lassen. In
diesem Fall die Unterschiede dokumentieren und einen neuen, konsistenten Ausgangssnapshot
aufnehmen. Fehler oder blockierende Quellenlücken dürfen nicht durch künstliche Metadaten
oder Änderungen an den Abnahmekriterien verdeckt werden.

## Nachweis und Abschluss

Der Abnahmebericht hält je Serie Quellenumfang, persistierte Hefte, Zukunftshefte,
fehlende optionale Daten, Cover-/Metadatenbefunde, Referenzen, Veröffentlichung sowie
Ergebnis des zweiten Laufs fest. Code-/Image-Stand und Testbefehle gehören ebenfalls hinein.
Erst wenn diese Nachweise vorliegen, ist der vollständige Live-Import nachgewiesen.

Die Umgebung kann mit demselben Compose-Projektnamen gestoppt werden. Volumes bleiben
für Nachprüfungen erhalten. Eine Löschung der Abnahmevolumes ist ein gesonderter Schritt;
keine globalen Docker-Bereinigungsbefehle verwenden.

## John Sinclair mit allen Auflagen (27. Dezember 2026)

Dieser Lauf weist den vollständigen Import, die Freigabe und den unveränderten Wiederholungslauf von John Sinclair
nach und erfüllt damit auch die Abnahme von [Issue 177](https://github.com/McNamara84/lilly/issues/177). Er bildet das
spätere Vorgehen in der Produktion nach: Bestand der bisherigen Version, Update, Import, einzelne Freigaben.

| Schritt | Ergebnis |
| --- | --- |
| Erstimport mit `d8a8a12`, also ohne weitere Auflagen (Job 1) | 2.529 Hefte neu, Band 2530 als künftiges Heft übersprungen, keine Fehler |
| Freigabe und Nutzerdaten in dieser Version | 16 Einträge zweier Konten (vorhanden, doppelt, gesucht), drei Lesestatus, eine Bewertung, ein Kommentar |
| Update auf den Stand dieser Änderung | Nutzerdaten unverändert |
| Import mit Auflagen (Job 2) | Hauptauflage: 2.529 Hefte unverändert. Weitere Auflagen: 787, 448, 218 und 140 Hefte neu, ohne Warnungen und verborgen. Nutzerdaten unverändert |
| Freigabe der 2. Auflage | Nur diese wird sichtbar. Die sechs Wünsche gelten jetzt wie vorgesehen für jede Auflage; alle übrigen Nutzerdaten unverändert |
| Freigabe der 3., 4. und 5. Auflage | Jeweils nur die freigegebene wird sichtbar, Nutzerdaten unverändert |
| Wiederholungsimport (Job 3) | Alle 2.529 und 1.593 Hefte unverändert, nichts neu oder aktualisiert, Nutzerdaten unverändert |
| Prüfskript für Job 2 und 3 | Bestanden mit `repeat_verified: true`: keine Nummernlücken, alle Referenzbände, gleiche Prüfsummen für Hefte, Metadaten und Sammlung |

Die drei Warnungen der Hauptauflage sind bekannt: Im Wiki fehlen die Titelbilder der Bände 571 und 1776, und 22 Hefte
tragen ein auffällig frühes Erscheinungsdatum. 470 Hefte haben im Wiki kein Datum.

Zusätzlich geprüft:

- Die Titel, die LILLY für die vier Auflagen ausliefert, stimmen bis auf Schreibweisen mit der
  [unabhängigen Titelliste](john-sinclair-editions.md) überein. Einzige echte Abweichung ist Band 310 der 2. und
  3. Auflage: Dort wiederholt die Liste den Titel von Band 309.
- Alle 57 Romane ohne Heft in der Hauptauflage haben Titel, Autor und eine eigene Quelle: 50 aus dem Gespenster-Krimi
  und die sieben Ersatzromane der 4. und 5. Auflage.
- Stichproben in der Oberfläche: Doppelband 750/751 mit zwei Romanen, Band 58 der 4. Auflage, Auflagenwahl der
  Serienseite und Importprüfung.

Abweichungen vom normalen Betrieb: Das Wiki war an diesem Tag langsam und antwortete zeitweise mit HTTP 504. Seine
Texte wurden deshalb gebündelt abgerufen, lokal gespeichert und dem Importer über einen lokalen Dienst geliefert. 140
davon wurden mit einzeln abgerufenen Antworten verglichen und waren identisch. In den Testabbildern war die
Pause zwischen zwei Anfragen von 500 auf 10 ms verkürzt. Der [Vollständigkeitsbericht](import-audits/john-sinclair.md)
entstand mit der normalen Pause, aber mit denselben gespeicherten Texten.
