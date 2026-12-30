# LILLY – Listing Inventory for Lovely Little Yellowbacks

## Anforderungskatalog

**Version 1.0** | Stand: 06. März 2026 | Autor: Holger Ehrmann

---

## Inhaltsverzeichnis

1. [Projektübersicht](#1-projektübersicht)
2. [Rahmenbedingungen](#2-rahmenbedingungen)
3. [Funktionale Anforderungen](#3-funktionale-anforderungen)
4. [Nicht-funktionale Anforderungen](#4-nicht-funktionale-anforderungen)
5. [Zustandsbewertungsskala für Heftromane](#5-zustandsbewertungsskala-für-heftromane)
6. [Datenmodell (Übersicht)](#6-datenmodell-übersicht)
7. [Abgrenzungen](#7-abgrenzungen)
8. [Roadmap (Entwurf)](#8-roadmap-entwurf)
9. [Glossar](#9-glossar)

---

## 1. Projektübersicht

LILLY (Listing Inventory for Lovely Little Yellowbacks) ist eine Open-Source-Webanwendung zur Verwaltung und zum Tausch von Heftroman-Sammlungen im deutschsprachigen Raum. Die Anwendung richtet sich an Sammlerinnen und Sammler deutscher Heftromane (auch bekannt als Groschenromane oder Groschenhefte) und bietet eine zentrale Plattform zur Katalogisierung, Präsentation und zum Tausch von Romanheften.

Das Projekt adressiert eine bestehende Lücke im Markt: Während es generische Bücherverwaltungen und allgemeine Sammlersoftware gibt, existiert keine spezialisierte Lösung für die Bedürfnisse von Heftroman-Sammlern. Diese haben besondere Anforderungen hinsichtlich Zustandsbewertung, serienbasierter Verwaltung und dem Fehlen von ISBN-Nummern.

### 1.1 Steckbrief

| Eigenschaft           | Wert                                                                     |
| --------------------- | ------------------------------------------------------------------------ |
| **Projektname**       | LILLY – Listing Inventory for Lovely Little Yellowbacks                  |
| **Projekttyp**        | Open-Source-Webanwendung (PWA)                                           |
| **Lizenz**            | Open Source (GPLv3)                                                      |
| **Zielgruppe**        | Sammler/innen deutschsprachiger Heftromane                               |
| **Initiale Serien**   | Maddrax – Die dunkle Zukunft der Erde; Geisterjäger John Sinclair        |
| **Datenquellen**      | Maddraxikon (de.maddraxikon.com); Gruselroman-Wiki (gruselroman-wiki.de) |
| **Technologie**       | Progressive Web App (PWA), self-hosted                                   |
| **Autor / Initiator** | Holger Ehrmann                                                           |

---

## 2. Rahmenbedingungen

### 2.1 Technische Rahmenbedingungen

- **Architektur:** Progressive Web App (PWA) mit einer einzigen Codebasis für alle Plattformen (Windows, macOS, Linux, iOS, Android).
- **Hosting:** Self-Hosting auf eigenem Server bzw. VPS. Kein Vendor-Lock-in durch Cloud-Anbieter.
- **Offline-Fähigkeit:** Grundfunktionen der Sammlungsverwaltung müssen offline verfügbar sein (Service Worker, lokaler Cache). Synchronisation bei Wiederherstellung der Netzwerkverbindung.
- **Internationalisierung (i18n):** Initiale Oberflächensprache ist Deutsch. Die Architektur muss von Beginn an i18n-fähig sein, um spätere Übersetzungen zu ermöglichen.
- **Responsive Design:** Die Anwendung muss auf allen Bildschirmgrößen (Smartphone, Tablet, Desktop) vollständig nutzbar sein. Mobile-First-Ansatz empfohlen.

### 2.2 Organisatorische Rahmenbedingungen

- **Open Source:** Der gesamte Quellcode wird unter der GNU General Public License v3.0 (GPLv3) veröffentlicht. Community-Beiträge sind erwünscht.
- **Kein kommerzielles Geschäftsmodell:** LILLY ist ein Community-Projekt. Es wird kein Unternehmen gegründet. Es gibt keinen Verkauf, keine Provisionen, keine Werbung.
- **Datenschutz:** Konformität mit der DSGVO ist erforderlich, insbesondere hinsichtlich Nutzerdaten, Profil-Öffentlichkeit und Nachrichten.
- **Urheberrecht:** Für die von Bastei Lübbe publizierten Serien liegt dem Projekt die Erlaubnis vor, sämtliche Cover zu verwenden. Außerdem dürfen die Logos aller unterstützten Serien verwendet werden. Den genauen Umfang dokumentiert [media-permissions.md](media-permissions.md) einmal zentral; LILLY wertet deshalb keine Lizenzmetadaten der Fan-Wikis aus und zeigt keine Lizenzangaben je Bild. Cover anderer Verlage werden erst importiert, wenn dort eine Freigabe oder andere Rechtsgrundlage eingetragen ist. Nutzer-Uploads unterliegen der Verantwortung der Nutzer.

---

## 3. Funktionale Anforderungen

_Legende Prioritäten: **MUSS** = zwingend für Release 1.0; **SOLL** = geplant für Release 1.0; **KANN** = wünschenswert, ggf. spätere Version._

_Legende Kategorien: SV = Sammlungsverwaltung; DI = Datenimport; TA = Tausch; CO = Community; BN = Benutzerverwaltung; FO = Foto/Medien; UX = Bedienung._

### 3.1 Sammlungsverwaltung

| ID     | Beschreibung                                                                                                                                                                                                                                                | Prio | Kat. |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| SV-001 | Nutzer können aus den verfügbaren Heftroman-Serien einzelne Hefte zu ihrer persönlichen Sammlung hinzufügen.                                                                                                                                                | MUSS | SV   |
| SV-002 | Zu jedem Heft in der Sammlung kann der Zustand gemäß der Heftroman-Zustandsskala Z0 bis Z4 angegeben werden. Die verbindlichen Beschreibungen stehen in Kapitel 5.                                                                                          | MUSS | SV   |
| SV-003 | Nutzer können zu jedem Heft in ihrer Sammlung persönliche Notizen hinterlegen (z. B. Besonderheiten, Auflagenhinweise, Erinnerungen). Notizen sind Teil der Sammlung und werden bei einer öffentlich freigegebenen Sammlung ebenfalls öffentlich angezeigt. | SOLL | SV   |
| SV-004 | Die Sammlung kann nach Serie, Heftnummer, Zustand, Titel und Autor gefiltert und sortiert werden.                                                                                                                                                           | MUSS | SV   |
| SV-005 | Nutzer können Hefte als „Vorhanden“, „Doppelt/Tauschbar“ oder „Gesucht“ markieren.                                                                                                                                                                          | MUSS | SV   |
| SV-006 | Eine Übersichtsansicht zeigt den Sammlungsfortschritt pro Serie als Balken oder Prozentwert an (z. B. „437 von 620 Heften – 70,5 %“).                                                                                                                       | MUSS | SV   |
| SV-007 | Eine Rasteransicht zeigt alle Hefte einer Serie als Grid mit Kennzeichnung der vier Zustände „Vorhanden“, „Doppelt/Tauschbar“, „Gesucht“ und „Fehlend“. Die Kennzeichnung erfolgt nicht ausschließlich durch Farbe.                                         | SOLL | SV   |
| SV-008 | Import und Export der Sammlungsdaten im CSV- und JSON-Format.                                                                                                                                                                                               | SOLL | SV   |
| SV-009 | Nutzer können mehrere Exemplare desselben Heftes getrennt erfassen. Jedes Exemplar hat eigenen Status, Zustand, Notizen und Fotos. Auflagen unterscheidet SV-013.                                                                                           | KANN | SV   |
| SV-010 | Nutzer können jeden Roman einer aktiven Serie als gelesen oder ungelesen markieren. Der Lesestatus ist privat und unabhängig vom Besitz; mehrere Exemplare und Auflagen zählen als ein Roman.                                                               | SOLL | SV   |
| SV-011 | Serienübersichten zeigen den Lesefortschritt als gelesene von bisher erschienenen Romanen der Hauptauflage mit Prozentwert und Balken, deutlich getrennt vom Sammlungsfortschritt.                                                                          | SOLL | SV   |
| SV-012 | Lesestatus, Bewertung und Kommentare gelten für einen Roman und sind in allen Auflagen gleich. Ein Heft mit mehreren Romanen zeigt sie je Roman getrennt und gilt als gelesen, sobald alle seine Romane gelesen sind.                                       | SOLL | SV   |
| SV-013 | Bei Serien mit mehreren Auflagen wählen Nutzer die Auflage eines Exemplars oder Wunsches aus dem Katalog. Bei Exemplaren ist auch „Auflage unbekannt“ möglich, bei Wünschen „Jede Auflage“. Tausch, Sammlungsfortschritt, geteilte Listen, Offline-Bestand und Sammlungsdateien berücksichtigen die Auswahl. | SOLL | SV   |
| SV-014 | Bei Serien mit mehreren Auflagen lassen sich Serienseite, Raster, fehlende Hefte, Sammlung und Wunschkandidaten auf eine Auflage umschalten; die Auswahl steht in der Adresse. Romane, die nur in einer anderen oder unbekannten Auflage vorhanden sind, haben ein eigenes Kennzeichen. Der Fortschritt erscheint zusätzlich je Auflage, von der mindestens ein Exemplar vorhanden ist. | SOLL | SV   |
| SV-018 | Die Seiten einer Serie zeigen höchstens 50 Hefte. Die gewählte Seite steht in der Adresse und bleibt nach „Zurück“ erhalten. Eine Heftnummer öffnet die Seite mit diesem Heft und hebt es hervor. Keine Seite ist auf dem Handy breiter als der Bildschirm.                                                                                                                             | SOLL | SV   |
| UX-002 | Jede Seite bietet einen zurückhaltenden, zugänglichen Feedback-Dialog. Die Nachricht geht per E-Mail an alle aktiven Admins mit bestätigter Adresse. Kontaktangaben sind freiwillig; Empfänger werden nicht offengelegt.                                    | SOLL | UX   |
| UX-003 | Die Serienauswahl zeigt je Serie eine kompakte Karte mit lokal gespeichertem Logo oder Monogramm. Serienname, Heftzahl und Status bleiben immer als Text lesbar.                                                                                            | SOLL | SV   |
| UX-004 | Formulare zur Anmeldung und Registrierung zeigen Fehler erst nach dem Absenden und setzen den Fokus auf das erste fehlerhafte Feld. Nachgeladene Inhalte verschieben keine Bedienelemente, damit jeder Klick sein Ziel trifft.                              | MUSS | UX   |
| UX-007 | Nutzer wählen das Farbschema „System“, „Hell“ oder „Dunkel“. Die Auswahl bleibt auf dem Gerät gespeichert und gilt ab dem ersten Bild jeder Seite.                                                                                                          | SOLL | UX   |
| UX-008 | Jede Fehlermeldung ist deutsch, nennt das Problem und den nächsten Schritt. Texte der API erscheinen nie in der Oberfläche; technische Texte des Importers stehen nur im Adminbereich und heißen „Technische Details“.                                      | MUSS | UX   |
| UX-009 | Texte, Links, Felder, Fortschrittsbalken und Meldungen erfüllen im hellen und dunklen Theme die Kontraste nach WCAG 2.1 AA. Automatische Tests messen sie auf den fertigen Seiten.                                                                          | MUSS | UX   |
| UX-010 | Erfolg und Fehler einer Aktion stehen direkt am benutzten Knopf, bleiben bis zur nächsten Aktion sichtbar und werden Screenreadern gemeldet. Eingaben bleiben bei einem Fehler erhalten.                                                                    | MUSS | UX   |
| UX-012 | Angemeldete erfahren unter der Kopfzeile, wenn sie offline sind, Änderungen warten, der Abgleich scheitert oder ein Konflikt besteht. Die Zeile verdeckt keinen Inhalt. Ist alles synchron, erscheint sie nicht. Der letzte Abgleich steht im Profil und lässt sich dort neu starten. | MUSS | UX   |
| UX-013 | Unbekannte Adressen antworten mit Status 404 und einer deutschen Seite, die zurück in LILLY führt. Fehlende oder nicht freigegebene Inhalte erklären sich ebenso und verraten nicht, ob es sie gibt.                                                        | MUSS | UX   |
| UX-015 | Ein Sprunglink führt die Tastatur auf jeder Seite direkt zum Inhalt. Die Navigation hebt den aktuellen Bereich sichtbar und für Screenreader hervor.                                                                                                        | MUSS | UX   |
| PWA-002 | Übersicht, Sammlung und Serienraster öffnen sich nach der ersten Anmeldung auch ohne Verbindung direkt über ihre Adresse, auch nach einem Update des Servers.                                                                                               | MUSS | UX   |

### 3.2 Seriendaten und Datenimport

| ID     | Beschreibung                                                                                                                                                                                                                                                                                                                   | Prio | Kat. |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ---- |
| DI-001 | Zum Release werden die Stammdaten der Serien „Maddrax – Die dunkle Zukunft der Erde“ und „Geisterjäger John Sinclair“ vollständig importiert (Heftnummer, Titel, mindestens ein Autor, vollständige Quellenreferenz). Das Ersterscheinungsdatum ist optional; vorhandene Angaben werden validiert und fehlende bei späteren Synchronisationen ergänzt.                                                                                                                                | MUSS | DI   |
| DI-002 | Datenquelle für Maddrax ist das Maddraxikon (de.maddraxikon.com). Datenquelle für John Sinclair ist das Gruselroman-Wiki (gruselroman-wiki.de).                                                                                                                                                                                | MUSS | DI   |
| DI-003 | Der Datenimport erfolgt als initialer Vollimport mit anschließendem regelmäßigem Vollvergleich per Cronjob (z. B. wöchentlich), um neue Hefte sowie verbesserte Metadaten laufender Serien automatisch zu übernehmen.                                                                                                          | MUSS | DI   |
| DI-004 | Referenzcover werden aus den Wiki-Quellen importiert, sofern Verlag und Serie in [media-permissions.md](media-permissions.md) freigegeben sind.                                                                                                                                                                                | SOLL | DI   |
| DI-005 | Das Datenimport-System muss modular aufgebaut sein, sodass weitere Heftroman-Serien und Datenquellen mit vertretbarem Aufwand hinzugefügt werden können (z. B. Perry Rhodan via Perrypedia).                                                                                                                                   | MUSS | DI   |
| DI-006 | Zu jeder Serie werden Metadaten gespeichert: Serienname, Verlag, Genre, Erscheinungsrhythmus, Gesamtzahl der Hefte (soweit bekannt), Status (laufend/abgeschlossen).                                                                                                                                                           | SOLL | DI   |
| DI-007 | Der Datenimport kann ausschließlich von Admins über die WebUI gestartet und verwaltet werden. Normale Nutzer haben keinen Zugriff auf Import-Funktionen.                                                                                                                                                                       | MUSS | DI   |
| DI-008 | Imports laufen asynchron im Hintergrund. Der Admin kann den Fortschritt anhand getrennter Ergebniszähler verfolgen. Fortschritt, Fehler und Abbruchwunsch werden in der Datenbank persistiert; nach einem Serverneustart ist ein unterbrochener Lauf als solcher sichtbar und kann als verknüpfter Vollscan wiederholt werden. | MUSS | DI   |
| DI-009 | Importierte Seriendaten sind für normale Nutzer zunächst nicht sichtbar. Admins müssen eine importierte Serie nach Prüfung der Daten explizit aktivieren, bevor sie für alle Nutzer zugänglich wird.                                                                                                                           | MUSS | DI   |
| DI-010 | Admins können nach einem Import die importierten Daten in einer Prüfansicht stichprobenartig kontrollieren, inklusive Cover-Vorschau, Metadaten und Link zum Wiki-Quelleneintrag.                                                                                                                                              | MUSS | DI   |
| DI-011 | Die Modularität des Importers wird durch ein Trait-basiertes Adapter-System (`WikiAdapter`-Trait) in einer Shared Rust Library (`importer-core`) realisiert. Neue Adapter können durch Implementierung des Traits hinzugefügt werden, ohne Kern- oder Backend-Code zu ändern.                                                  | MUSS | DI   |
| DI-012 | Vor der Aufnahme einer weiteren Serie weist eine dokumentierte Prüfung nach, dass die Quelle alle erschienenen Hefte der Publikationslinie genau einmal enthält. Ohne bestandene Prüfung lässt sich die Serie nicht freischalten. Bei bereits freigegebenen Serien erscheint eine Warnung für Admins; Daten werden dabei nie gelöscht. Verfahren: [adding-import-adapter.md](adding-import-adapter.md). | MUSS | DI   |
| DI-041 | Der Katalog unterscheidet Auflage, Heft und Roman. Jede Serie hat genau eine Hauptauflage und beliebig viele weitere Auflagen. Heftnummern sind nur innerhalb einer Auflage eindeutig. Ein Heft enthält einen oder mehrere Romane in fester Reihenfolge und kann einen Nummernbereich tragen (Doppelband); derselbe Roman kann in mehreren Auflagen erscheinen. Gesamtzahl, Fortschritt und fehlende Hefte beziehen sich auf die Hauptauflage. | MUSS | DI   |
| DI-042 | Ein Import-Modul kann weitere Auflagen derselben Serie beschreiben. Der Import leitet ihre Hefte aus der Hauptauflage ab, prüft jede Auflage auf fehlende oder doppelte Nummern, unbekannte Romane und Ausnahmen ohne Beleg und zeigt Ergebnisse und Fehler je Auflage. Admins geben jede weitere Auflage einzeln frei; bis dahin sehen nur sie die Auflage. Eine fehlerhafte Auflage beeinträchtigt die Hauptauflage nicht. Hefte ohne eigenes Cover zeigen das der Hauptauflage mit Hinweis. Verfahren: [adding-import-adapter.md](adding-import-adapter.md#weitere-auflagen). | MUSS | DI   |
| DI-043 | Der Katalog enthält die 2. bis 5. Auflage der Heftserie „Geisterjäger John Sinclair“ einschließlich der Doppelbände 750–825, der 50 Sinclair-Romane aus dem Gespenster-Krimi und der sieben Ersatzromane. Jede Ableitungsregel ist mit einer Quelle und Stichproben belegt; widerspricht ein Beleg der Regel, bleibt die Auflage verborgen. Nicht enthalten sind Band 826–870 („John Sinclair Spezial“), Taschenbücher, Jubiläumsbände, Classics und Sonder-Editionen. Belege: [john-sinclair-editions.md](john-sinclair-editions.md). | MUSS | DI   |

### 3.3 Tausch-System

| ID     | Beschreibung                                                                                                                                                                       | Prio | Kat. |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| TA-001 | Nutzer können Hefte, die sie als „Doppelt/Tauschbar“ markiert haben, für den Tausch anbieten.                                                                                      | MUSS | TA   |
| TA-002 | Nutzer können eine „Suche“-Liste führen mit Heften, die sie suchen (automatisch ableitbar aus der Fehl-Liste).                                                                     | MUSS | TA   |
| TA-003 | Das System bietet semi-automatisches Matching: Wenn Nutzer A ein Heft anbietet, das Nutzer B sucht (und umgekehrt), werden beide über einen potenziellen Tausch benachrichtigt.    | MUSS | TA   |
| TA-004 | Tauschpartner können sich über ein internes Nachrichtensystem kontaktieren, um Details (Versand, Zustand etc.) zu klären.                                                          | MUSS | TA   |
| TA-005 | Ein Tausch kann von beiden Seiten als „Abgeschlossen“ markiert werden. Abgeschlossene Tausche aktualisieren automatisch die jeweiligen Sammlungen. Sobald eine Seite den Erhalt bestätigt hat, können nur noch Admins den Tausch abbrechen. | SOLL | TA   |
| TA-006 | LILLY ist ausdrücklich eine Tausch-Plattform. Es gibt keine Kauf-/Verkaufsfunktion, keine Preisangaben und kein Zahlungssystem. Der finanzielle Aspekt wird bewusst ausgeklammert. | MUSS | TA   |
| TA-007 | Nutzer können ein optionales Bewertungssystem für Tauschpartner nutzen (z. B. Zuverlässigkeit, Zustandsangaben korrekt).                                                           | KANN | TA   |
| TA-008 | Mitglieder können eine erhaltene Tauschbewertung melden. Admins entfernen sie oder weisen die Meldung zurück; das bewertete Mitglied erfährt das Ergebnis.                         | SOLL | TA   |

### 3.4 Benutzerverwaltung und Authentifizierung

| ID     | Beschreibung                                                                                                                                                                                                                                                                                         | Prio | Kat. |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| BN-001 | Registrierung ist möglich über klassische E-Mail/Passwort-Kombination.                                                                                                                                                                                                                               | MUSS | BN   |
| BN-002 | Registrierung ist alternativ möglich über OAuth-Anbieter (mindestens Google und GitHub).                                                                                                                                                                                                             | MUSS | BN   |
| BN-003 | Nutzer können ein Profil mit Anzeigename, Avatar und optionaler Standortangabe (für Tausch-Nähe) anlegen.                                                                                                                                                                                            | MUSS | BN   |
| BN-004 | Nutzer können unabhängig wählen, ob ihr Profil und ihre Sammlung öffentlich oder privat sind. Bei einer öffentlichen Sammlung werden die zugehörigen persönlichen Heftnotizen öffentlich angezeigt; die Oberfläche weist vor der Freigabe darauf hin. Beide Einstellungen sind standardmäßig privat. | MUSS | BN   |
| BN-005 | Passwort-Reset per E-Mail muss implementiert sein.                                                                                                                                                                                                                                                   | MUSS | BN   |
| BN-006 | Konten mit Passwort können freiwillig eine Zwei-Faktor-Authentifizierung (2FA) einrichten. Danach verlangt die Anmeldung mit Passwort zusätzlich einen Code aus einer Authenticator-App oder einen einmaligen Wiederherstellungscode. Passkey, Google und GitHub bleiben unverändert.                | KANN | BN   |
| BN-008 | Es existiert ein Rollensystem mit den Rollen „User" (Standard) und „Admin". Admins haben erweiterte Rechte für Datenimport und Serienverwaltung.                                                                                                                                                     | MUSS | BN   |
| BN-009 | Der erste Admin wird über eine Environment-Variable (`ADMIN_EMAIL`) beim Serverstart befördert. Weitere Admins können per CLI-Befehl befördert werden.                                                                                                                                               | MUSS | BN   |
| BN-007 | Nutzer können ihren Account und alle zugeordneten Daten vollständig löschen (Recht auf Löschung gemäß DSGVO).                                                                                                                                                                                        | MUSS | BN   |
| BN-010 | Registrierung und Anmeldung sind mit einem Passkey möglich, ohne ein Passwort anzulegen. E-Mail-Bestätigung und Datenschutz-Einwilligung gelten unverändert; Passwort, Google und GitHub bleiben gleichwertige Wege.                                                                                 | MUSS | BN   |
| BN-011 | Nutzer können mehrere Passkeys hinzufügen, benennen und entfernen, andere Sitzungen beenden und den Zugang nach Verlust aller Passkeys per E-Mail-Link wiederherstellen. Die letzte Anmeldemethode lässt sich nicht entfernen.                                                                       | MUSS | BN   |
| BN-012 | Betreiber können für genau ein Konto einen verlorenen zweiten Faktor über die Kommandozeile des Servers zurücksetzen. Das Mitglied wird per E-Mail informiert; einen Weg über die Oberfläche oder API gibt es nicht.                                                                                 | SOLL | BN   |
| BN-013 | Nach der Anmeldung öffnet sich die Seite, die eine Anmeldung verlangt hat, mit allen Parametern. Das gilt auch mit zweitem Faktor, Passkey, Google und GitHub. Ziele außerhalb von LILLY werden ignoriert.                                                                                           | SOLL | BN   |
| BN-015 | Anmeldung und Registrierung bieten nur eingerichtete Anmeldearten an. Ohne Passkeys, Google und GitHub bleibt allein das Formular.                                                                                                                                                                   | SOLL | BN   |

### 3.5 Foto- und Medienverwaltung

| ID     | Beschreibung                                                                                                                                                          | Prio | Kat. |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| FO-001 | Zu jedem Heft in der Sammlung kann das importierte Referenz-Cover einer freigegebenen Serie angezeigt werden.                                                         | MUSS | FO   |
| FO-002 | Nutzer können eigene Fotos zu ihren Heften hochladen (z. B. Zustandsdokumentation, Rückseite, Besonderheiten). Upload per Kamera oder aus vorhandenen Fotos. | MUSS | FO   |
| FO-003 | Hochgeladene Fotos werden serverseitig gespeichert und sind an das jeweilige Heft in der Nutzer-Sammlung gebunden.                                                    | MUSS | FO   |
| FO-004 | Fotos werden automatisch komprimiert und in einheitlicher Größe gespeichert, um Speicherplatz zu sparen.                                                              | SOLL | FO   |
| FO-005 | Pro Heft können mindestens 4 eigene Fotos hochgeladen werden.                                                                                                         | SOLL | FO   |

### 3.6 Community-Features

| ID     | Beschreibung                                                                                                                                     | Prio | Kat. |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ---- |
| CO-001 | Öffentliche Sammler-Profile zeigen Statistiken an: Sammlungsfortschritt pro Serie (absolut und prozentual), Gesamtzahl der Hefte, Mitglied seit. | MUSS | CO   |
| CO-002 | Nutzer können Kommentare und Bewertungen (z. B. 1–5 Sterne) zu einzelnen Romanen abgeben.                                                        | SOLL | CO   |
| CO-003 | Wunschlisten (gesuchte Hefte) und Tausch-Listen (doppelte Hefte) können öffentlich geteilt werden, optional als direkter Link.                   | MUSS | CO   |
| CO-004 | Nutzer können die öffentlichen Sammlungen anderer Nutzer durchsuchen und einsehen.                                                               | SOLL | CO   |
| CO-005 | Eine übergreifende Statistik-Seite zeigt aggregierte Daten: beliebteste Serien, aktivste Tauscher, am häufigsten gesuchte Hefte.                 | KANN | CO   |
| CO-006 | Mitglieder können fremde Kommentare zu Romanen melden. Admins entfernen den Kommentar oder weisen die Meldung zurück.                            | SOLL | CO   |

---

## 4. Nicht-funktionale Anforderungen

### 4.1 Performance

- Die Anwendung muss auf mobilen Geräten mit durchschnittlicher Internetverbindung innerhalb von 3 Sekunden vollständig geladen sein (First Contentful Paint).
- Suche und Filterung innerhalb der eigenen Sammlung muss auch bei > 5.000 Einträgen performant sein (< 500 ms Antwortzeit).
- Der Lighthouse Performance Score der PWA sollte mindestens 90 betragen.

### 4.2 Verfügbarkeit und Betrieb

- Self-Hosting auf einem einzelnen VPS mit Docker-Containerisierung.
- Deployment via Docker Compose oder vergleichbar. Einfache Installation mit dokumentiertem Setup-Prozess.
- **NFR-OPS-003:** Automatisierte Backups der Datenbank und der Nutzer-Uploads einschließlich Wiederherstellung nach Hostverlust ([#61](https://github.com/McNamara84/lilly/issues/61)). Die bestätigten lokalen Sicherungen erfüllen den Schutz vor vollständigem VPS-/Speicherverlust noch nicht; dieser Teil bleibt außerhalb des aktuellen Umfangs offen und wird in der [Betriebsabnahme](operations-acceptance.md#offene-abnahme-wiederherstellung-nach-vollständigem-hostverlust) ausdrücklich verfolgt.
- **NFR-OPS-005:** Fehlen Pflichtangaben im Impressum oder die Einstellungen für Passkeys, sehen Admins das unter „Hinweise“ mit den Namen der Variablen. Besucher sehen keine Variablennamen. Die Version der Datenschutzerklärung gehört zum Text und wird nicht eingestellt.
- Monitoring-Endpunkt (Health Check) für den Betrieb.

### 4.3 Sicherheit

- HTTPS-Pflicht für alle Verbindungen.
- Passwort-Hashing mit argon2id.
- Schutz gegen gängige Angriffsvektoren: SQL Injection, XSS, CSRF.
- Rate Limiting für Authentifizierungs-Endpunkte und API-Zugriffe.
- Upload-Validierung: nur erlaubte Dateitypen (JPEG, PNG, WebP), maximale Dateigröße pro Upload.
- **NFR-SEC-005:** Passkeys werden serverseitig nach WebAuthn geprüft: feste Relying-Party-ID und Origins, einmalige kurzlebige Vorgänge, bestätigte Nutzerprüfung und nur die zur Prüfung nötigen öffentlichen Daten ([#132](https://github.com/McNamara84/lilly/issues/132)).

### 4.4 Datenschutz (DSGVO)

- Impressum und Datenschutzerklärung müssen vorhanden sein.
- Nutzer müssen der Datenverarbeitung bei Registrierung zustimmen.
- Recht auf Auskunft: Nutzer können einen Export aller über sie gespeicherten Daten anfordern.
- Recht auf Löschung: Vollständige Accountlöschung inkl. aller zugeordneten Daten.
- Gemeinsame abgeschlossene oder abgebrochene Tauschhistorie darf für den anderen Teilnehmer nur irreversibel anonymisiert erhalten bleiben; eigene Nachrichtentexte des gelöschten Kontos werden entfernt.
- Ein älterer Backup-Stand darf ein bereits endgültig gelöschtes Konto nicht wieder öffentlich oder authentifizierbar machen.
- Keine Weitergabe personenbezogener Daten an Dritte.

### 4.5 Wartbarkeit und Erweiterbarkeit

- Modularer Aufbau: Neue Heftroman-Serien müssen durch Hinzufügen eines Datenimport-Moduls integrierbar sein, ohne Kerncode zu ändern.
- API-First-Ansatz: Alle Funktionen sind über eine REST- oder GraphQL-API erreichbar. Die PWA nutzt dieselbe API.
- Automatisierte Tests (Unit, Integration) mit einer Mindest-Testabdeckung von 70 %.
- CI/CD-Pipeline für automatisiertes Testing und Deployment.
- Dokumentation: README, API-Dokumentation, Entwickler-Handbuch für Community-Beiträge.

---

## 5. Zustandsbewertungsskala für Heftromane

Die folgende Skala ist der etablierte Standard in der Heftroman-Sammlerszene und wird in LILLY als Pflichtfeld bei der Erfassung verwendet:

| Stufe  | Bezeichnung        | Beschreibung                                                                                                                                                                                                                                                                                      |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Z0** | Druckfrisch        | Druckfrisches neues Heft ohne jegliche Mängel. Innenseiten noch weiß.                                                                                                                                                                                                                             |
| **Z1** | Sehr gut erhalten  | Sehr gut erhaltenes Heft mit minimalen Gebrauchsspuren und ohne Risse. Keine Beschriftung oder Aufkleber auf der Titelseite. Heftklammern dürfen leicht angerostet sein, aber ohne Rostflecken auf dem Papier. Kein oder nur minimaler Lesewulst. Innenseiten leicht bräunlich.                   |
| **Z2** | Gut erhalten       | Gut erhaltenes Heft mit Gebrauchsspuren, beispielsweise kleinen Rissen am Rand und leichtem Lesewulst. Klammern angerostet. Keine Beschriftungen oder Aufkleber auf der Titelseite. Innenseiten bräunlich, aber nicht fleckig.                                                                    |
| **Z3** | Stärker beschädigt | Heft mit stärkeren Beschädigungen, größeren Einrissen und starkem Lesewulst. Klammern angerostet bis verrostet. Geringe Beschriftungen oder Aufkleber auf der Titelseite. Innenseiten stark gedunkelt und fleckig. Das Heft ist noch nicht zerfleddert und hat keine losen oder fehlenden Seiten. |
| **Z4** | Stark beschädigt   | Stark beschädigtes Heft. Titelbild eingerissen und/oder deutlich störende Beschriftungen beziehungsweise Aufkleber auf der Titelseite. Innenseiten deutlich braun. Das Heft wirkt zerfleddert und kann lose oder fehlende Seiten haben.                                                           |

---

## 6. Datenmodell (Übersicht)

Die folgenden Kernentitäten bilden das Datenmodell von LILLY. Das detaillierte Datenbankschema wird im technischen Designdokument spezifiziert.

### 6.1 Kernentitäten

- **Serie (Series):** Serienname, Verlag, Genre, Erscheinungsrhythmus, Status, Datenquelle-URL, Gesamtzahl Hefte.
- **Heft (Issue):** Heftnummer, Titel, Autor(en), Ersterscheinungsdatum, Serienzugehörigkeit, Cover-URL, Zyklus/Handlungsabschnitt.
- **Roman (Novel):** Titel. Lesestatus, Bewertungen und Kommentare gehören zum Roman und gelten für jedes Heft, das ihn enthält.
- **Nutzer (User):** Anzeigename, E-Mail (verschlüsselt), Passwort-Hash, OAuth-Referenzen, Passkeys (nur öffentliche Prüfdaten), optionaler zweiter Faktor (verschlüsselt), Avatar, Standort (optional), Profil- und Sammlungssichtbarkeit.
- **Auflage (Edition):** Serien-Referenz, Name, optionales Erkennungsmerkmal. Jedes Heft gehört zu genau einer Auflage.
- **Sammlungseintrag (CollectionEntry):** Nutzer-Referenz, Heft-Referenz, Angabe, ob die Auflage feststeht, Exemplarnummer, Zustand (Z0–Z4), Status (vorhanden/doppelt/gesucht), Notizen, eigene Fotos.
- **Tausch (Trade):** Anbieter, Nachfrager, angebotene Hefte, gesuchte Hefte, Status (offen/akzeptiert/abgeschlossen/abgebrochen), Nachrichten-Thread.
- **Nachricht (Message):** Absender, Empfänger, Tausch-Referenz (optional), Inhalt, Zeitstempel, Gelesen-Status.
- **Kommentar (Comment):** Nutzer-Referenz, Roman-Referenz, Text, Zeitstempel.
- **Bewertung (Rating):** Nutzer-Referenz, Roman-Referenz, 1–5 Sterne, Zeitstempel.

---

## 7. Abgrenzungen

Folgende Funktionen sind bewusst nicht Teil von LILLY:

- **Kein Kauf-/Verkaufssystem:** LILLY ist ausschließlich eine Tauschplattform. Verkäufe können allenfalls informell über das Nachrichtensystem zwischen Nutzern vereinbart werden, werden aber nicht durch die Plattform unterstützt oder gefördert.
- **Kein Zahlungssystem:** Keine Integration von Zahlungsdienstleistern, keine Preisangaben, keine Provisionen.
- **Kein Forum oder Chat:** Die Kommunikation beschränkt sich auf das interne Nachrichtensystem im Kontext von Tauschvorgängen und Direktnachrichten. Ein vollwertiges Forum ist nicht vorgesehen.
- **Keine eigene Content-Erstellung:** LILLY erstellt keine eigenen redaktionellen Inhalte zu den Serien. Die Stammdaten stammen aus externen Fan-Wikis.
- **Keine E-Book- oder Digital-Reader-Funktion:** LILLY verwaltet physische Heftromane, keine digitalen Inhalte.

---

## 8. Roadmap (Entwurf)

### 8.1 Phase 1 – MVP (Release 1.0)

- Sammlungsverwaltung für Maddrax und John Sinclair
- Datenimport aus Maddraxikon und Gruselroman-Wiki
- Zustandsbewertung (Z0–Z4)
- Nutzerregistrierung (E-Mail, OAuth, Passkey)
- Tausch-Matching und Nachrichtensystem
- Öffentliche Profile und Statistiken
- Foto-Upload für eigene Hefte
- PWA mit Offline-Grundfunktionalität

### 8.2 Phase 2 – Erweiterung

- Weitere Serien (z. B. Perry Rhodan, Professor Zamorra, Ren Dhark)
- Erweiterte Tausch-Features (Bewertungssystem für Tauschpartner)
- Aggregierte Community-Statistiken
- Benachrichtigungssystem (E-Mail, Push)
- Mehrsprachigkeit (Englisch als zweite Sprache)

### 8.3 Phase 3 – Vision

- Ringtausch-Algorithmus (A→B→C→A)
- Barcode-/Cover-Scan zur schnellen Erfassung
- Integration weiterer Datenquellen und internationaler Heftroman-Serien
- Sammler-Events und Tauschbörsen-Kalender

---

## 9. Glossar

| Begriff                   | Erläuterung                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Heftroman**             | Gehefteter Roman im Format DIN C5 bis A5, erscheint periodisch im Zeitschriftenhandel. Auch: Groschenroman, Groschenheft.             |
| **Yellowback**            | Historischer englischer Begriff für billige, in gelbe Umschläge gebundene Trivialromane des 19. Jahrhunderts. Namensgebend für LILLY. |
| **Zustandsskala (Z0–Z4)** | Standardisierte Bewertungsskala für den physischen Zustand von Romanheften in der deutschen Sammlerszene.                             |
| **PWA**                   | Progressive Web App. Webanwendung, die wie eine native App installiert und teilweise offline genutzt werden kann.                     |
| **Fan-Wiki**              | Von Fans betriebene, auf MediaWiki basierende Wissensdatenbank zu einer Heftroman-Serie (z. B. Maddraxikon, Perrypedia).              |
| **Matching**              | Automatischer Abgleich von Angebots- und Suchlisten verschiedener Nutzer zur Identifikation potenzieller Tauschpartner.               |
| **i18n**                  | Internationalisierung (Internationalization). Architektonische Vorbereitung einer Anwendung für mehrere Sprachen.                     |
| **Self-Hosting**          | Betrieb der Anwendung auf eigener Infrastruktur (eigener Server / VPS) statt bei einem Cloud-Anbieter.                                |

---

_Ende des Anforderungskatalogs_
