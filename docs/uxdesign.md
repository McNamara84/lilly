# LILLY – UI/UX-Konzept

## Listing Inventory for Lovely Little Yellowbacks

**Version 1.0** | Stand: 06. März 2026 | Autor: Holger Ehrmann

---

## Inhaltsverzeichnis

1. [Design-Philosophie](#1-design-philosophie)
2. [Maschinenlesbare Spezifikationen](#2-maschinenlesbare-spezifikationen)
3. [Visual Identity](#3-visual-identity)
4. [Layout und Navigation](#4-layout-und-navigation)
5. [Kernkomponenten](#5-kernkomponenten)
6. [Screens und Seitenstruktur](#6-screens-und-seitenstruktur)
7. [Interaktions- und Animationskonzept](#7-interaktions--und-animationskonzept)
8. [Responsive Strategie](#8-responsive-strategie)
9. [Barrierefreiheit](#9-barrierefreiheit)
10. [Copilot-Hinweise für Entwickler](#10-copilot-hinweise-für-entwickler)

---

## 1. Design-Philosophie

LILLY folgt der Ästhetik des **Glassmorphism**: halbtransparente, milchig-unscharfe Oberflächen, die über einem farbigen Hintergrund schweben. Diese Designsprache wurde bewusst gewählt, weil Heftroman-Cover kräftige, farbenfrohe Illustrationen besitzen – auf dem glasartigen, leicht abgedunkelten Hintergrund kommen diese besonders gut zur Geltung.

**Kernprinzipien:**

- **Cover first:** Die Titelbilder der Heftromane sind das visuelle Herzstück. Jede Designentscheidung priorisiert deren Sichtbarkeit und Wirkung.
- **Glassmorphism mit Maß:** Blur-Effekte werden für Container, Navigation und modale Elemente eingesetzt, nicht für jeden Textblock. Content-Lesbarkeit geht vor Effekt.
- **Adaptives Theming:** Die App respektiert die Systemeinstellung (`prefers-color-scheme`) und bietet zusätzlich das Menü „Farbschema“ in der Kopfzeile (System / Hell / Dunkel). Die Auswahl bleibt auf dem Gerät gespeichert und gilt schon für das erste Bild; ohne Auswahl folgt die Seite dem System sofort. Dark Mode ist die optimale Ansicht für Cover-Präsentation, Light Mode für längeres Lesen.
- **Thumb-friendly Mobile UX:** Navigation über Bottom Navigation Bar, große Touch-Targets (min. 44px), Gesten für Schnellaktionen.
- **Sammlerfreude:** Micro-Animations beim Hinzufügen zur Sammlung, visuelle Fortschrittsbalken, und ein Sammlungsgrid, das den Besitz stolz visualisiert.

---

## 2. Maschinenlesbare Spezifikationen

Das UI/UX-Konzept ist in drei maschinenlesbare JSON-Dateien aufgeteilt, die von AI-Assistenten wie GitHub Copilot direkt interpretiert werden können:

| Datei                | Inhalt                                                                              | Zweck                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `design-tokens.json` | Farben, Typografie, Abstände, Glassmorphism-Parameter, Animationen, Breakpoints     | Fundament des Design-Systems. Wird in Tailwind-Config und CSS Custom Properties überführt. |
| `components.json`    | Komponentenspezifikationen mit Props, Varianten, visuellem Verhalten, Dateistruktur | Blaupause für jede Svelte-Komponente. Copilot kann daraus Boilerplate generieren.          |
| `screens.json`       | Seitenstruktur, Routing, Abschnitte pro Screen, Datenquellen, Interaktionen         | Definiert jede Seite der App mit ihren Bestandteilen und Verhalten.                        |

**Verwendung mit Copilot / AI-Assistenten:**

Beim Entwickeln einer neuen Komponente oder Seite sollte der AI-Assistent die relevante JSON-Datei als Kontext erhalten. Beispiel-Prompt: "Erstelle die Svelte-Komponente CoverCard basierend auf der Spezifikation in components.json und den Design Tokens aus design-tokens.json."

---

## 3. Visual Identity

### 3.1 Farbsystem

Das Farbsystem ist in `design-tokens.json` unter `color` vollständig spezifiziert.

**Primärfarbe: Cyan (brand.primary)**
Die Cyan-Palette (50–950) bildet die Markenidentität. Der Basiswert `#06b6d4` (500) wird für Akzente, aktive Zustände und CTAs verwendet. Auf dunklem Hintergrund erzeugt Cyan einen unverwechselbaren, technisch-modernen Look, der sich klar von den warmen, bunten Heftroman-Covern abhebt und diese dadurch visuell hervorhebt.

**Akzentfarbe: Sky Blue (brand.accent)**
Sky Blue wird sparsam für sekundäre Highlights eingesetzt und ergänzt die Primärfarbe harmonisch.

**Farben mit Bedeutung (Links, Meldungen, Felder)**
Die Markenfarbe und die Signalfarben sind Flächenfarben. Als Text sind sie auf hellem Grund zu blass. Links, Fehler, Erfolge und Rahmen haben deshalb eigene Variablen mit einem Wert je Theme (siehe 10.4). Links sind immer unterstrichen. Auf Cyan steht schwarze Schrift. Feste Farbwerte sind in Komponenten nicht erlaubt; Ausnahmen wie Logos und QR-Codes nennt `tests/error-usage.test.ts`.

**Zustandsfarben (condition.Z0–Z4)**
Eine intuitive Grün-zu-Rot-Skala kodiert den Heftzustand von druckfrisch (Grün) bis stark beschädigt (Rot). Diese Farben werden als Badges auf Cover-Karten und als Chips im Zustandswähler verwendet.

**Sammlungsstatus-Farben (collection_status)**
Vier Farben kennzeichnen den Besitzstatus: Cyan für vorhanden, Lila für doppelt/tauschbar, Amber für gesucht, transparent für fehlend. Ein Roman, der nur in einer anderen oder unbekannten Auflage vorhanden ist, bekommt keine eigene Farbe, sondern einen cyanfarbenen Rahmen, das Kürzel „A“ und das Symbol zweier überlappender Hefte.

### 3.2 Typografie

**Primärschrift: Inter**

Inter ist eine speziell für Bildschirme optimierte Open-Source-Schrift mit exzellentem Support für tabulare Zahlen (`font-feature-settings: "tnum"`), was für die zahlenlastigen Sammlungsstatistiken ideal ist. Die Schrift wird als Self-Hosted-Font mit dem Frontend gebündelt (kein externer CDN-Aufruf zur Laufzeit), mit einem System-Font-Stack als Fallback.

Die typografische Hierarchie (h1–h4, body, caption, label, stat_number) ist in `design-tokens.json` unter `typography.styles` definiert.

### 3.3 Glassmorphism

Vier Glassmorphism-Varianten sind definiert (siehe `design-tokens.json` unter `glassmorphism`):

- **card:** Standard-Container für Inhalte. 16px Blur, subtiler Border, Schatten.
- **card_elevated:** Für modale Elemente (Detail-Sheets, Command Palette). 24px Blur, stärkerer Schatten.
- **navbar:** Top Bar und Bottom Navigation. 20px Blur, unterer/oberer Border.
- **sidebar:** Desktop-Sidebar. 20px Blur, rechter Border.

Der Blur-Effekt wird über `backdrop-filter: blur()` realisiert. Die Hintergrund- und Border-Farben passen sich über CSS Custom Properties automatisch an Light/Dark Mode an.

### 3.4 Ikonografie

LILLY verwendet **Lucide Icons** (Open Source, MIT-Lizenz), die bereits als Svelte-Komponenten verfügbar sind (`lucide-svelte`). Lucide bietet einen konsistenten, clean Style mit 24px-Standardgröße und 1.5px Strichstärke, der hervorragend zur Glassmorphism-Ästhetik passt.

---

## 4. Layout und Navigation

### 4.1 App Shell

Die App verwendet ein adaptives Shell-Layout, das sich am Breakpoint `lg` (1024px) grundlegend ändert:

**Desktop (≥ 1024px):**

```
┌──────────────────────────────────────────────────────┐
│  TopBar (sticky, glassmorphism)           🔍 🌓 🔔 👤│
├────────────────┬─────────────────────────────────────┤
│                │                                     │
│  Sidebar       │    Main Content Area                │
│  (glass,       │    (scrollable)                     │
│  280px / 72px, │                                     │
│  collapsible)  │    max-width: 1280px                │
│                │    centered                         │
│                │                                     │
│  ┌──────┐      │                                     │
│  │☰ / ◀│      │                                     │
│  └──────┘      │                                     │
└────────────────┴─────────────────────────────────────┘
```

**Mobil (< 1024px):**

```
┌──────────────────────────┐
│  TopBar (sticky, glass)  │
├──────────────────────────┤
│                          │
│   Main Content Area      │
│   (scrollable,           │
│    full width)           │
│                          │
│                          │
├──────────────────────────┤
│  BottomNav (fixed, glass)│
│  🏠  📚  🔄  💬  👤     │
└──────────────────────────┘
```

### 4.2 Navigationsstruktur

Die fünf primären Navigationsziele sind in Sidebar und BottomNav identisch:

| Icon           | Label       | Route         | Funktion                               |
| -------------- | ----------- | ------------- | -------------------------------------- |
| LayoutGrid     | Übersicht   | `/`           | Übersicht, Statistiken, Schnellzugriff |
| Library        | Sammlung    | `/collection` | Eigene Sammlung verwalten              |
| ArrowLeftRight | Tausch      | `/trades`     | Tausch-Matching und aktive Tausche     |
| MessageCircle  | Nachrichten | `/messages`   | Internes Nachrichtensystem             |
| User           | Profil      | `/profile`    | Eigenes Profil und Einstellungen       |

Die Sidebar enthält zusätzlich den sekundären Eintrag **Entdecken** (`/explore`, Icon: Search), der unterhalb der fünf Haupteinträge platziert ist. In der BottomNav ist Entdecken nicht enthalten: Angemeldet steht es mobil als Symbol in der TopBar und als Schnellzugriff auf der Übersicht, ohne Anmeldung als Textlink in der TopBar.

Für Nutzer mit der Rolle `admin` wird unterhalb der sekundären Einträge ein weiterer Abschnitt **Admin** angezeigt (Icon: Shield, Route: `/admin`). Dieser Eintrag ist für normale Nutzer nicht sichtbar. In der BottomNav wird der Admin-Bereich nicht angezeigt — auf Mobilgeräten steht er als Symbol in der TopBar.

**Stand der Umsetzung:** Die Sidebar gibt es noch nicht. Bis dahin zeigt die TopBar ab `md` (768px) dieselben Ziele als Textlinks, ohne „Übersicht“, weil das Logo dorthin führt. Die BottomNav erscheint deshalb nur unterhalb von `md` statt unterhalb von `lg`. Elemente, die fest am unteren Bildschirmrand stehen, halten über die CSS-Variable `--bottom-nav-space` Abstand zu ihr.

**Aktueller Bereich:** Er ist ab `md` in der Linkfarbe unterstrichen, in der BottomNav liegt das Symbol auf der Markenfarbe. `aria-current` nennt ihn Screenreadern: `page` auf der Seite selbst, `true` auf ihren Unterseiten. Dazu gehören auch: `/account` zu „Profil“, `/series`, `/issues` und `/users` zu „Entdecken“. Auf der Startseite ist das Logo hervorgehoben, wo es keinen eigenen Eintrag „Übersicht“ gibt.

**Statuszeile:** Unter der TopBar erscheint eine schmale Zeile, wenn es etwas zu sagen gibt: „Offline“, „3 Änderungen warten“, „Synchronisierung fehlgeschlagen“, „1 Konflikt“ oder „Eine neue App-Version ist verfügbar“. Ein Knopf daneben führt zum nächsten Schritt. Die Zeile gehört zum Seitenfluss: Der Inhalt rückt nach unten, nichts wird verdeckt, und beim Scrollen bleibt sie stehen. Ist alles synchron, gibt es keine Zeile. Besucher sehen nur den Hinweis auf eine neue Version. Leisten, die unter der TopBar stehen bleiben, halten über `--status-height` Abstand.

**Fußzeile:** Impressum, Datenschutz und, wenn der Browser es anbietet, „LILLY installieren“.

### 4.3 Globale Suche (Command Palette)

Über `Cmd+K` / `Ctrl+K` oder das Suchsymbol in der TopBar öffnet sich eine zentrierte, glassmorphe Suchbox, die serienübergreifend nach Heften, Serien und Sammlern suchen kann. Das Konzept folgt dem etablierten Command-Palette-Pattern (bekannt aus VS Code, GitHub, Linear).

---

## 5. Kernkomponenten

Alle Komponenten sind in `components.json` vollständig spezifiziert. Hier eine Zusammenfassung der wichtigsten:

### 5.1 CoverCard

Die CoverCard ist das visuelle Herzstück von LILLY. Sie zeigt ein Heftroman-Cover im Format 2:3 mit kontextuellen Overlays:

- **Linke Spalte:** Heftnummer (Glass-Pill, Monospace-Font), darunter „✓ Gelesen“
- **Rechte Spalte:** Zustand (farbig nach Z0–Z4), darunter „Doppelt“ oder „Gesucht“, darunter „Ausstehend“ oder „Konflikt“

Alle Kennzeichen liegen auf dem Cover und überdecken weder Titel noch Auflage. Das gilt auch für Platzhalter, Ersatzcover und schmale Karten. Der Titel steht immer unter dem Cover.

Hover-Effekt: 5% Scale-up mit Glow-Schatten (Cyan). Fehlende Hefte haben einen gestrichelten Rand, und ihr Coverbild erscheint mit 40% Opacity, was visuell sofort die Lücken in der Sammlung zeigt. Nummer, Titel und Auflage bleiben gut lesbar.

### 5.2 CoverGrid

CSS-Grid mit `auto-fill` und `minmax(140px, 1fr)` für vollautomatische responsive Spaltenanzahl. Karten außerhalb des sichtbaren Bereichs überspringt der Browser beim Zeichnen (`content-visibility: auto`). Sie bleiben dabei für Tastatur, Vorlesen und die Suche im Browser erreichbar, anders als bei einer virtualisierten Liste. Cover laden erst in der Nähe des sichtbaren Bereichs (`loading="lazy"`).

`LoadMore` steht unter dem Raster und nennt den Stand, zum Beispiel „400 von 2.529 Einträgen“. Beim Scrollen lädt die Liste dreimal je 100 Einträge nach. Danach wartet sie auf den Knopf „Weitere laden“, damit die Fußzeile erreichbar bleibt; ein Klick erlaubt drei weitere automatische Schritte. Wer den Knopf benutzt, landet mit dem Fokus auf dem ersten neuen Heft. Scheitert das Nachladen, bleiben die Einträge stehen, und der Knopf heißt „Erneut versuchen“.

### 5.3 ConditionChips

Horizontale Chip-Gruppe für die Zustandsauswahl Z0–Z4. Jeder Chip ist in der jeweiligen Zustandsfarbe gehalten (von Grün bis Rot). Ausgewählter Chip: gefüllt mit Glow. Nicht ausgewählt: Glass-Hintergrund, gedämpfter Text. Die Gruppe ist ein Tab-Stopp; Pfeiltasten, `Pos1` und `Ende` wechseln den Zustand. Dasselbe gilt für Status und Statusfilter.

### 5.4 SeriesProgressBar

Animierter Fortschrittsbalken mit Cyan-zu-Blue-Gradient. Zeigt "437 von 620 — 70,5%" im Body-Small-Stil. Lila-Segment am Ende für doppelte Hefte. Spring-Animation beim Einblenden.

Bei Serien mit mehreren Auflagen folgt darunter eingerückt ein schmaler Balken für jede Auflage, von der ein Exemplar vorhanden ist. Ein Satz erklärt, dass Exemplare unbekannter Auflage nur zum Fortschritt der Serie zählen.

#### Lesestatus und Lesefortschritt

Der Lesefortschritt (`ReadingProgressBar`) steht immer unter einer eigenen Überschrift und nennt „12 von 620 gelesen — 1.9%“. Ein gestreifter grüner Balken und das Wort „gelesen“ trennen ihn ohne Farbabhängigkeit vom Sammlungsfortschritt. Er zählt Romane der Hauptauflage. Ohne erschienene Romane ersetzt ein erklärender Text den Balken.

Gelesene Hefte tragen ein ✓ im Serienraster und „✓ Gelesen“ auf der CoverCard. Der Schalter „Gelesen“ (`ReadingToggle`) in den Heftdetails speichert sofort und unabhängig vom Sammlungsformular. Offline ist er deaktiviert und nennt den Grund. Enthält ein Heft mehrere Romane, zeigt `ReadingStatus` je Roman einen Schalter mit dessen Titel; das ✓ erscheint, sobald alle gelesen sind.

#### Referenzcover

`IssueCover` reserviert das Seitenverhältnis und zeigt bei fehlendem oder nicht ladbarem Bild den Platzhalter „#42 Kein Cover“. Steht ein anderes Cover für ein fehlendes, nennt ein Textstreifen am unteren Bildrand seine Herkunft, zum Beispiel „Cover: 1. Auflage“ oder „Cover: Gespenster-Krimi 66“. In der Statistik und auf Tauschkarten steht dieser Hinweis als Text neben dem kleinen Cover. Metadaten und Aktionen bleiben dabei nutzbar. Eigene Fotos erscheinen ausschließlich im getrennten Fotobereich des Exemplars.

#### Serienkarten

Die Serienauswahl zeigt je Serie eine `SeriesCard`. Oben steht das Logo auf einer Fläche fester Höhe: vollständig, unverzerrt und in beiden Themes auf dem Hintergrund, der für das Logo hinterlegt ist. Darunter stehen Name, Heftzahl, Status und Lesefortschritt als Text. Bis das Logo geladen ist und wenn es fehlt, erscheint dort ein Monogramm; die Karte ändert ihre Größe nicht. Karten sind höchstens 24 rem breit und werden zentriert, auch wenn es nur eine oder zwei gibt.

### 5.5 TradeMatchCard

Glassmorphism-Karte mit Zwei-Spalten-Layout: "Du bietest" (links) und "Du erhältst" (rechts), getrennt durch einen vertikalen Glass-Divider mit ArrowLeftRight-Icon. Kreisförmige Match-Score-Anzeige. Neben jedem Heft führt der Link „Details“ zur Heftseite, ohne die Auswahl zu ändern.

### 5.6 IssueDetailSheet

Kontextabhängiges Detail-Panel: auf Mobil als Bottom Sheet (von unten hochziehbar, max 85% Viewport-Höhe), auf Desktop als Seitenpanel (von rechts einfahrend, 420px breit). Enthält alle Informationen und Aktionen zu einem einzelnen Heft. Der Link „Bewertungen und Kommentare“ führt zur Heftseite.

Das Fenster ist ein modales `<dialog>`: Fokus und Bildlauf bleiben darin, und der Schließen-Knopf bleibt auch bei langem Inhalt sichtbar. `Escape`, die Zurück-Taste, ein Klick daneben und der Wechsel zu einem anderen Exemplar schließen oder wechseln sofort, solange nichts geändert ist. Mit ungespeicherten Änderungen fragt es zuerst „Änderungen verwerfen?“.

Beim Speichern und Entfernen ist das Fenster gesperrt, damit ein Doppelklick nichts zweimal auslöst. Schließt schon der erste Klick das Fenster oder eine Rückfrage, trifft der zweite nichts, was dahinter liegt. „Entfernen“ fragt immer nach und nennt, was verloren geht, zum Beispiel Notiz und Fotos. Auch der Wechsel zu „Gesucht“ fragt nach, wenn er Fotos löscht. Fehler erscheinen im Fenster neben dem Knopf.

Erschien ein Roman in mehreren Auflagen, zeigt der Editor hier und auf der Heftseite das Auswahlfeld „Auflage“ (`EditionSelect`), zum Beispiel „2. Auflage, Band 58, grüner Rand“. Dazu kommt „Auflage unbekannt“ oder bei Wünschen „Jede Auflage“, womit neue Wünsche beginnen. Bei nur einer Auflage erscheinen weder Auswahl noch Auflagenname. Die Liste der eigenen Exemplare umfasst alle Auflagen des Romans. Variantcover und Aufkleber gehören in die Notiz.

### 5.7 EditionSwitch

Zeile aus Links über Heftlisten, zum Beispiel „1. Auflage“, „2. Auflage“ und „5. Auflage“. Die gewählte Auflage ist gefüllt und trägt ein Häkchen; `aria-current` nennt sie Screenreadern. Weil es Links sind, funktionieren Neuladen, Teilen, Zurückgehen und das Öffnen in einem neuen Tab. Fokus und Bildlauf bleiben beim Wechsel stehen. Darunter beschreibt ein Satz die Auswahl, etwa mit dem Erkennungsmerkmal „grüner Rand“. Bei nur einer aktiven Auflage erscheint nichts. Nennt die Adresse eine unbekannte Auflage, steht dort ein Hinweis mit einem Link zur Hauptauflage.

Listen mit Heftnummern nennen immer die Auflage, weil „Band 58“ mehrdeutig ist. Steht die Auflage eines Eintrags nicht fest, sagt der Zusatz, wozu die Nummer gehört: „Jede Auflage (Nr. der 1. Auflage)“.

### 5.8 ActionMessage

Ergebnis einer Aktion direkt unter ihrem Knopf: Häkchen und grüner Text für Erfolg, Warndreieck und roter Text für Fehler. Es bleibt stehen, bis die nächste Aktion beginnt, und erscheint auch bei gleichem Text neu, damit Screenreader es wieder vorlesen. Liegt die Stelle außerhalb des Fensters, rollt die Seite gerade so weit, dass Kopfleiste und untere Navigation nichts verdecken. Wann eine Meldung hier und wann als Toast erscheint, steht in 7.4.

### 5.9 PageNotice

Karte anstelle des Seiteninhalts mit Überschrift, einem erklärenden Satz und bei Ladefehlern dem Knopf „Erneut versuchen“, der nur die Daten neu lädt. Die Fehlerseite und alle Detailseiten verwenden sie.

---

## 6. Screens und Seitenstruktur

Alle Screens sind in `screens.json` vollständig spezifiziert. Hier eine Übersicht der Seitenstruktur:

### 6.1 Sitemap

```
/                         Dashboard (auth)
/collection               Sammlung mit CoverGrid (auth)
/collection/add           Hefte schnell hinzufügen (auth)
/series                   Serienübersicht – alle aktiven Serien (public)
/series/[slug]            Seriendetail mit Heft-Grid (public)
/issues/[id]              Heftdetail (public)
/trades                   Tausch-Hub: Matches + Aktive (auth)
/trades/offers            Tauschbare Hefte verwalten (auth)
/trades/wanted            Wunschliste verwalten (auth)
/trades/wanted/add        Wünsche gesammelt hinzufügen (auth)
/trades/[id]              Einzelner Tausch (auth)
/shared/[token]           Geteilte Wunsch- oder Tauschliste (public)
/messages                 Nachrichtenübersicht (auth)
/messages/[id]            Nachrichtenthread (auth)
/explore                  Entdecken: öffentliche Sammlungen (public)
/explore/statistics       Community-Statistik mit Ranglisten (public)
/users/[name]             Öffentliches Sammlerprofil (public)
/profile                  Eigenes Profil + Settings (auth)
/admin                    Admin-Bereich Einstieg (admin, redirect zu /admin/series)
/admin/series             Serien-Verwaltung: alle Serien inkl. inaktive (admin)
/admin/import             Import starten + Import-Historie (admin)
/admin/import/[id]        Import-Detail: Fortschritt + Prüfansicht (admin)
/admin/trades             Tausche mit nur einer Bestätigung (admin)
/admin/warnings           Hinweise: Einrichtung, unvollständige Serien + Feedback-Zustellung (admin)
/login                    Anmeldung
/register                 Registrierung
/privacy                  Datenschutzerklärung
```

### 6.2 Schlüssel-Screens im Detail

**Dashboard (`/`):** Vier StatsCards als Übersichts-KPIs, Fortschrittsbalken pro Serie, Top-3-Tauschvorschläge, Aktivitäts-Timeline. Zwei-Spalten-Layout auf Desktop. Am Seitenende steht zurückhaltend das Modul „Neuigkeiten“ mit der neuesten Version; weitere Einzelheiten und ältere Versionen sind eingeklappt.

**Sammlung (`/collection`):** FilterBar (sticky) + CoverGrid mit Nachladen beim Scrollen (siehe 5.2). Eine neue Suche beginnt am Anfang der Liste. Nach dem Speichern, Entfernen oder Synchronisieren bleiben Liste und Position erhalten. Floating Action Button zum Hinzufügen. Long-Press für Multi-Select und Batch-Operationen. Bei einer Serie mit mehreren Auflagen ergänzt die FilterBar das Auswahlfeld „Auflage“, das auch fehlende Hefte begrenzt.

**Hefte verwalten (`/collection/add`):** Serienauswahl, dann responsives Nummern-Grid mit den vier farblich und textlich gekennzeichneten Zuständen „Vorhanden“, „Doppelt/Tauschbar“, „Gesucht“ und „Fehlend“. Ein Tap beziehungsweise Tastendruck öffnet die Heftdetails; Status, Zustand und persönliche Notiz werden dort bewusst gespeichert. Ein Rasterklick fügt nichts unmittelbar hinzu und löscht nichts unmittelbar. Bei mehreren Auflagen schaltet der `EditionSwitch` das Raster um; Romane, die nur in einer anderen oder unbekannten Auflage vorhanden sind, zeigen das eigene Kennzeichen „A“. Serie und Auflage stehen in der Adresse.

**Serie (`/series/[slug]`):** Kopf mit den Angaben zur Serie, `EditionSwitch` und Cover-Raster mit 50 Heften je Seite. Darunter stehen nur „Zurück“, „Seite 2 von 51“ und „Weiter“. Seite und Auflage stehen in der Adresse. Bei mehreren Seiten öffnet das Feld „Heft Nr.“ die Seite mit diesem Heft, scrollt dorthin, setzt den Fokus auf die Karte und umrandet sie drei Sekunden lang. Ein Doppelband ist unter beiden Nummern zu finden. Fehlt die Nummer, steht das am Feld, und die Liste bleibt stehen.

**Profil (`/profile`):** Eigene Angaben, Sichtbarkeit, Konto und der Abschnitt „Auf diesem Gerät“. Er erklärt die Offline-Kopie, nennt den letzten Abgleich und enthält „Jetzt synchronisieren“ sowie, wenn möglich, „LILLY installieren“. Er erscheint auch offline.

**Tausch (`/trades`):** Drei-Tab-Ansicht mit "Vorschläge" (TradeMatchCards), "Aktive Tausche" und "Historie" für abgeschlossene beziehungsweise abgebrochene Tausche. Semi-automatisches Matching wird visuell durch Match-Score-Ringe dargestellt. Die privaten Projektionen der tauschbaren Hefte und Wünsche werden über `/trades/offers` und `/trades/wanted` separat verwaltet. Beide Seiten enthalten ein aufklappbares Feld „per Link teilen“ mit Schalter, Auswahl der sichtbaren Details, Link und Kopierknopf.

**Geteilte Liste (`/shared/[token]`):** Öffentliche Kartenansicht mit Cover, Serie, Nummer und Titel, dazu Auflage und Zustand nur nach Freigabe. Eigene Zustände für Laden, leere Liste, Fehler und ungültigen oder abgeschalteten Link. Die Seite ist von Suchmaschinen ausgenommen.

**Nachrichten (`/messages`):** Responsive Inbox aller tauschbezogenen Threads. Ein Eintrag öffnet `/messages/[id]`; derselbe Thread bleibt zusätzlich in `/trades/[id]` erreichbar. Neue Nachrichten werden während eines geöffneten Threads regelmäßig nachgeladen.

**Anmelden (`/login`):** Zentrierte Glassmorphism-Karte auf animiertem Gradient-Mesh-Hintergrund. Zuerst das E-Mail/Passwort-Formular, darunter „Passwort vergessen?“ und „Registrieren“, zuletzt die weiteren Anmeldearten: „Mit Passkey anmelden“ mit „Passkey verloren?“ sowie Google und GitHub. Es erscheinen nur eingerichtete Anmeldearten. Weil sie erst nach dem Laden bekannt sind, stehen sie ganz unten und verschieben nichts. Unterstützte Browser bieten Passkeys zusätzlich als Autofill im E-Mail-Feld an, ohne ungefragt ein Fenster zu öffnen. Darunter folgt dasselbe Modul „Neuigkeiten“ wie auf dem Dashboard. Bei Konten mit zweitem Faktor ersetzt nach dem richtigen Passwort ein Feld für den Code das Formular; ein Link wechselt zum Wiederherstellungscode, ein weiterer zurück zum Passwort.

**Registrieren (`/register`):** Gleicher Aufbau wie die Anmeldung: Formular, „Anmelden“, dann die eingerichteten weiteren Anmeldearten. Wer schon angemeldet ist, sieht beide Seiten nicht, sondern gelangt direkt weiter.

**Fehler in diesen Formularen:** Felder zeigen Fehler erst nach dem Absenden, auch auf `/forgot-password` und `/reset-password`. Der Fokus springt zum ersten fehlerhaften Feld. Danach aktualisieren sich die Meldungen beim Tippen. Eine Meldung beim Verlassen eines Felds verschöbe den Knopf, der gerade gedrückt wird, und der Klick ginge verloren.

**Anmeldung und Sicherheit (`/account/security`):** Vom Profil aus erreichbar. Liste der eigenen Passkeys mit Name, Erstellung und letzter Nutzung, dazu Umbenennen, Entfernen mit Bestätigungsdialog, Hinzufügen und „Andere Sitzungen beenden“. Liegt die Anmeldung länger als zehn Minuten zurück, bestätigt die Person sie direkt auf der Seite. Abbrüche am Gerät erscheinen als neutraler Hinweis, nicht als Fehler. Darunter steht der zweite Faktor: einrichten mit QR-Code oder Text, Wiederherstellungscodes einmal anzeigen, kopieren und speichern, ersetzen und abschalten.

**Konto wiederherstellen (`/recover-account`):** Ziel des Links aus der E-Mail. Neuer Passkey als erster Weg, ein Passwort als zweiter. Danach folgt die normale Anmeldung.

**Entdecken:** „Sammlungen“, „Serien“ und „Statistik“ teilen sich die Navigation `ExploreNavigation`. Sie steht auch über der Serienübersicht und den Seriendetails, damit Besucher ohne Anmeldung von der Startseite bis zu den Kommentaren eines Hefts finden.

**Serien-Übersicht (`/series`):** Cards pro aktive Serie mit Cover des ersten Hefts, Name, Genre, Heftanzahl und Status-Badge. Öffentlich zugänglich, keine Auth nötig.

**Serien-Detail (`/series/[slug]`):** Header mit Serien-Metadaten (Name, Verlag, Genre, Frequency, Status). Darunter paginiertes CoverGrid aller Hefte der Serie, bei mehreren Auflagen mit `EditionSwitch`. Jedes Heft verlinkt seine Heftseite.

**Heftdetail (`/issues/[id]`):** Oben stehen der Link zur Serie, in deren Heftliste die Auflage des Hefts gewählt ist, und Links zum vorherigen und nächsten Heft derselben Auflage. „Auch erschienen als“ verlinkt die Hefte der anderen Auflagen mit Nummer und Erkennungsmerkmal. Enthält ein Heft mehrere Romane, steht dabei, welcher gemeint ist.

**Tausch (`/trades/[id]`):** Bestätigen und Abbrechen fragen vorher nach und nennen die Folge. Hat eine Seite den Erhalt bestätigt, entfällt „Tausch abbrechen“ auf beiden Seiten; ein Hinweis verweist auf „Feedback“, falls die andere Seite nicht antwortet.

**Wünsche hinzufügen (`/trades/wanted/add`):** Serie wählen, Kandidaten suchen und gesammelt ankreuzen. Bei mehreren Auflagen beginnt der `EditionSwitch` mit „Jede Auflage“. Eine gewählte Auflage zeigt deren fehlende Hefte und legt Wünsche nur für sie an.

**Fehlerseite (alle unbekannten Adressen):** „Seite nicht gefunden“ mit den Links „Zur Startseite“ und „Entdecken“, dazu Kopfleiste und Navigation wie gewohnt. Bei anderen Fehlern steht dort „Da ist etwas schiefgegangen“ mit „Seite neu laden“. Kann nicht einmal der Rahmen der Seite geladen werden, erscheint die einfache Seite `error.html`.

**Fehlende Inhalte:** Hefte, Serien, Tausche, Unterhaltungen, Profile, Sammlungen und geteilte Listen erklären mit einer `PageNotice`, dass es sie nicht gibt oder dass sie nicht freigegeben sind. Beides hat denselben Text, damit niemand herausfindet, was existiert. Der Seitentitel nennt den Hinweis ebenfalls.

**Feedback (alle Seiten):** Ein beschrifteter Auslöser „Feedback“ ist ohne Scrollen sichtbar und bleibt optisch zurückhaltend: unterhalb von 1280 px als kleine Schaltfläche im Kopfbereich, darüber als senkrechter Reiter am rechten Rand. Er verdeckt weder Navigation noch Inhalte. Der modale Dialog enthält Textfeld, optionale Kategorie und freiwillige Rückfrage, dazu den Hinweis auf die Datenschutzerklärung. Versand, Erfolg und Fehler erscheinen im Dialog; ein Entwurf bleibt nach Abbruch oder Fehler erhalten, und die Seite dahinter behält ihre Eingaben. Fokus, `Escape`, dunkles und helles Farbschema sowie reduzierte Bewegung werden unterstützt.

### 6.3 Admin-Screens

Der Admin-Bereich ist unter `/admin/` als eigener Routenpräfix vom Nutzer-Bereich getrennt. Zugang nur für authentifizierte Nutzer mit Rolle `admin`. Das Layout enthält eine dedizierte Admin-Navigation (Sidebar-Eintrag oder TopBar-Link, nur für Admins sichtbar).

**Serien-Verwaltung (`/admin/series`):** Tabelle aller Serien (inkl. inaktive) mit Spalten: Name, Status (running/completed/cancelled), Aktiv-Badge (ja/nein), Anzahl importierte Hefte, letzter Import. Pro Serie: Toggle-Button zum Aktivieren/Deaktivieren. Weitere Auflagen stehen als eigene Zeilen unter ihrer Serie und lassen sich einzeln ausblenden. Das Deaktivieren fragt vorher nach.

**Import starten (`/admin/import`):** Dropdown zur Auswahl des Import-Adapters (aus API: Name + Version). Button „Import starten". Darunter: Import-Historie als Tabelle (Datum, Adapter, Status, Dauer, importierte Hefte, gestartet von).

**Import-Detail & Prüfansicht (`/admin/import/[id]`):**

- _Während Import läuft:_ Fortschrittsbalken mit „243 / 620 Hefte importiert", Status-Badge (pending → running → completed/failed). Automatisches Polling alle 3 Sekunden.
- _Nach Abschluss:_ Zusammenfassung (Gesamtzahl, Dauer, Fehler). Paginierte Liste der importierten Hefte (Nummer, Titel, Autor, Datum). Klick auf ein Heft öffnet Detail mit Cover-Vorschau, allen Metadaten und Link zum Wiki-Quelleneintrag. Button „Serie aktivieren" (wenn Serie noch inaktiv).
- _Bei weiteren Auflagen:_ je Auflage eine Karte (`ReleaseCard`) mit Merkmal, Quelle, Ergebnis, Hindernissen und eigenem Button „2. Auflage freigeben“. Heftliste und Fehlerliste nennen die Auflage, weil Nummern mehrfach vorkommen; die Heftliste lässt sich danach filtern.

**Tausche (`/admin/trades`):** Tausche mit nur einer Bestätigung, die ältesten zuerst: wer bestätigt hat, auf wen gewartet wird, Zahl der Hefte und Zeitpunkte. „Tausch beenden“ fragt nach und nennt die Folgen für beide Seiten. Nachrichten sind nicht einsehbar.

**Hinweise (`/admin/warnings`):** Zuerst „Einrichtung“: fehlendes Impressum, abgeschaltete Passkeys und wirkungslose Einstellungen, jeweils mit den Namen der Variablen. Danach freigegebene Serien mit fehlgeschlagener oder unvollständiger Prüfung und Link zum Import, zuletzt Feedback-E-Mails, die nicht zugestellt wurden, mit Fehlerart und „Erneut senden“. Die Admin-Navigation zeigt die Zahl der offenen Hinweise.

---

## 7. Interaktions- und Animationskonzept

### 7.1 Micro-Interactions

- **Heft zur Sammlung hinzufügen:** Spring-Animation (Scale 0.95 → 1.05 → 1.0) + kurzer Cyan-Glow + Toast-Notification "Heft #123 hinzugefügt ✓"
- **Zustand ändern:** Chip füllt sich mit Farbe, Ripple-Effekt vom Touchpunkt aus
- **Tausch vorschlagen:** CoverCards der angebotenen Hefte "fliegen" visuell zur Mitte (300ms)
- **Nachricht senden:** Message-Bubble federt von unten ein (spring easing)
- **Sammlung scrollen:** Cover-Bilder faden via Intersection Observer sanft ein (opacity 0 → 1, 200ms)

### 7.2 Seitenübergänge

SvelteKit Page Transitions mit Crossfade: ausgehende Seite fadet aus (200ms), eingehende Seite fadet ein (250ms). Detail-Ansichten (Issue, Trade) nutzen shared element transitions wo möglich (Cover-Bild animiert von Grid-Position zu Detail-Position).

### 7.3 Loading States

- **Skeleton Loading:** CoverGrid zeigt 12 Platzhalter-Karten mit Shimmer-Animation (linearer Gradient, der von links nach rechts wandert, 1.5s Loop)
- **Pull to Refresh:** Auf Mobil, Cyan-farbiger Spinner im TopBar-Bereich
- **Nachladen:** Der Knopf unter dem Grid zeigt „Lädt …“. Die geladenen Einträge bleiben sichtbar

### 7.4 Meldungen

**Aufbau:** Eine Fehlermeldung nennt zuerst, was nicht ging, und dann den nächsten Schritt: „Der Tausch konnte nicht geladen werden. LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.“ Kennt LILLY die Ursache genauer, steht nur dieser eigene Text da. Meldungen sind deutsch und duzen; englische Texte der API erscheinen nie.

**Ort:**

| Ergebnis | Darstellung |
| -------- | ----------- |
| Aktion mit einem Knopf auf der Seite | `ActionMessage` direkt unter dem Knopf |
| Aktion, die ihr Fenster schließt, etwa in `/collection/add` | Toast |
| Fehler in einer Rückfrage | In der Rückfrage, die offen bleibt |
| Seite oder Inhalt fehlt oder lädt nicht | `PageNotice` anstelle des Inhalts |
| Weitere Seite einer Liste lädt nicht | Hinweis unter der Liste, die Einträge bleiben sichtbar |

Eingaben bleiben bei jedem Fehler erhalten. Bleibt eine Änderung zunächst auf dem Gerät, weil die Verbindung fehlt oder der Server gerade nicht antwortet, sagt die Meldung das. Lehnt der Server eine Änderung ab, ist das immer ein Fehler, und die Eingaben bleiben stehen.

Der Ort gilt für alle neuen Seiten. Wunschliste, Tauschangebote und Adminseiten zeigen ihre Meldungen noch am Seitenanfang.

---

## 8. Responsive Strategie

### 8.1 Breakpoints

| Breakpoint             | Breite         | Layout-Änderungen                                                                  |
| ---------------------- | -------------- | ---------------------------------------------------------------------------------- |
| **< 640px** (sm)       | Telefon        | 2–3 Cover-Spalten, kompakte Stats, zweizeilige FilterBar ohne horizontales Scrollen |
| **640–767px** (sm–md)  | Großes Telefon | 3–4 Cover-Spalten, FilterBar mit allen Feldern ab 500px Fensterhöhe                |
| **768–1023px** (md–lg) | Tablet         | 4–5 Cover-Spalten, erweiterte FilterBar                                            |
| **≥ 1024px** (lg)      | Desktop        | Sidebar erscheint, BottomNav verschwindet (derzeit schon ab `md`, siehe 4.2), 5–8 Cover-Spalten, Zwei-Spalten-Layouts |
| **≥ 1280px** (xl)      | Großer Desktop | Max-Width-Container greift (1280px), zentrierter Content                           |

Auf dem Telefon und in niedrigen Fenstern zeigt die FilterBar zwei Zeilen: Serie und „Filter“ mit der Zahl der aktiven, gerade verborgenen Filter, darunter die Status-Chips, die sich nur auf sehr schmalen Geräten seitlich verschieben lassen. Die übrigen Felder, die Sortierung und „Zurücksetzen“ liegen in einem Feld über der Liste. „Ergebnisse anzeigen“ und Escape schließen es und setzen den Fokus zurück auf „Filter“.

### 8.2 Touch vs. Pointer

- **Touch-Geräte:** Größere Touch-Targets (min. 44×44px), Swipe-Gesten, Long-Press für Kontextaktionen, Bottom Sheet statt Dropdown
- **Pointer-Geräte:** Hover-Effekte, Tooltips, Rechtsklick-Kontextmenü, Side Panel statt Bottom Sheet, Keyboard Shortcuts (Cmd+K etc.)

---

## 9. Barrierefreiheit

- **WCAG 2.1 Level AA** als Mindestziel
- **Farbkontrast:** Alle Text-auf-Glass-Kombinationen erfüllen ein Kontrastverhältnis von mindestens 4.5:1. Glassmorphism-Hintergründe müssen ausreichend opak sein.
- **Fokus-Management:** Sichtbarer Fokusring (2px in der Linkfarbe, offset 2px) auf allen interaktiven Elementen. Focus-Trap in Modalen/Sheets über das native `<dialog>`. Nach dem Schließen steht der Fokus wieder auf dem Auslöser oder, wenn es ihn nicht mehr gibt, auf dem nächsten sinnvollen Element.
- **Rückfragen:** Vor endgültigen Aktionen fragt der `ConfirmDialog` mit `role="alertdialog"`. Überschrift und Knopf nennen die Aktion, der Text die Folge. Der Fokus beginnt auf dem Knopf, der nichts verändert.
- **Zurück-Taste:** Sie schließt das Detailfenster, statt die Seite zu verlassen.
- **Sprunglink:** Der erste Tab-Schritt jeder Seite zeigt „Zum Inhalt springen“, auch nach einem Wechsel innerhalb der App. SvelteKit setzt den Fokus dabei an den Anfang und meldet Screenreadern den Seitentitel.
- **Blättern:** „Weiter“, „Zurück“ und die Heftnummer einer Serie setzen den Fokus auf die neue Überschrift oder das Heft. Beim Browserverlauf bleibt er, wo er ist.
- **Semantisches HTML:** Korrekte Heading-Hierarchie, ARIA-Labels für Icon-Buttons, role="navigation" für Nav-Bereiche.
- **Screenreader:** Cover-Bilder erhalten alt-Text: "Cover von {Serienname} #{Nummer}: {Titel}". Status-Overlays werden als aria-label kommuniziert.
- **Reduzierte Bewegung:** Bei `prefers-reduced-motion: reduce` werden alle Animationen auf sofortige Zustandswechsel reduziert.
- **Tastaturnavigation:** Alle Funktionen per Tastatur erreichbar. CoverGrid unterstützt Pfeil-Tasten-Navigation.

---

## 10. Copilot-Hinweise für Entwickler

### 10.1 Dateistruktur der Spezifikation

```
docs/
├── uxdesign.md                ← Dieses Dokument (Übersicht, Richtlinien)
├── design-tokens.json         ← Farben, Fonts, Spacing, Glassmorphism
├── components.json            ← Komponentenspezifikationen
└── screens.json               ← Screen-/Seitenspezifikationen
```

### 10.2 Wie Copilot diese Dateien nutzen soll

Beim Erstellen einer neuen Svelte-Komponente:

1. Lade `design-tokens.json` für Farben, Abstände und Glassmorphism-Werte.
2. Lade `components.json` und suche die Spezifikation der gewünschten Komponente.
3. Implementiere die Komponente gemäß der Props, Varianten und visuellen Beschreibung.
4. Verwende Skeleton UI-Komponenten wo passend und ergänze Tailwind CSS für Custom-Styling.
5. Beachte die Responsive-Strategie und teste beide Modi (Light/Dark).

Beim Erstellen einer neuen Seite/Route:

1. Lade `screens.json` und suche die Spezifikation der gewünschten Seite.
2. Beachte `auth_required`, `layout`, `sections` und `data_source` Felder.
3. Komponiere die Seite aus den in `sections` referenzierten Komponenten.
4. Implementiere die in `interactions` beschriebenen Nutzerinteraktionen.

### 10.3 Tailwind CSS Custom Theme

Die Design Tokens müssen in die `tailwind.config.js` überführt werden. Hier das Mapping:

- `color.brand.*` → `theme.extend.colors.brand.*`
- `color.condition.*` → `theme.extend.colors.condition.*`
- `color.collection_status.*` → `theme.extend.colors.status.*`
- `glassmorphism.*` → Custom CSS Utility Classes (`.glass-card`, `.glass-elevated`, `.glass-nav`)
- `typography.font_family.*` → `theme.fontFamily.*`
- `shadows.glow*` → `theme.extend.boxShadow.glow*`
- `animation.*` → `theme.extend.transitionDuration.*` und `theme.extend.transitionTimingFunction.*`

### 10.4 CSS Custom Properties für Theming

Glassmorphism-Farben werden als CSS Custom Properties definiert, die sich je nach Theme ändern:

```css
/* Dark Mode (default or prefers-color-scheme: dark) */
:root[data-theme="dark"] {
  --glass: rgba(255, 255, 255, 0.05);
  --glass-border: rgba(255, 255, 255, 0.1);
  --glass-hover: rgba(255, 255, 255, 0.08);
  --surface-base: #0a0a0f;
  --surface-raised: #12121a;
  --text-primary: #f1f5f9;
  --text-secondary: #94a3b8;
  --link: #22d3ee;
  --color-error-foreground: #f87171;
  --color-success-foreground: #34d399;
}

/* Light Mode */
:root[data-theme="light"] {
  --glass: rgba(255, 255, 255, 0.6);
  --glass-border: rgba(255, 255, 255, 0.4);
  --glass-hover: rgba(255, 255, 255, 0.75);
  --surface-base: #f8fafc;
  --surface-raised: #ffffff;
  --text-primary: #0f172a;
  --text-secondary: #475569;
  --link: #0e7490;
  --color-error-foreground: #b91c1c;
  --color-success-foreground: #047857;
}
```

Fertige Klassen in `app.css` verwenden diese Variablen: `.link`, `.input` für Felder, `.track` für Fortschrittsbalken sowie `.notice-error` und `.notice-success` für Kästen mit Meldungen.

---

_Ende des UI/UX-Konzepts_
