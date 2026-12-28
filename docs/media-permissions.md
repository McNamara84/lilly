# Bildfreigaben für Cover und Serienlogos

Dieses Dokument ist die maßgebliche, projektweite Angabe dazu, welche Referenzcover und
Serienlogos LILLY zeigen darf. Grundlage sind direkte Freigaben der Rechteinhaber. Deshalb
wertet der Import keine Lizenz- oder Urheberangaben der Wikis aus, und die Oberfläche zeigt
keine Lizenzhinweise je Bild. Hochgeladene Fotos fallen nicht darunter; für sie sind die
Nutzer selbst verantwortlich.

## Referenzcover

Freigegeben sind sämtliche Cover der Serien von Bastei Lübbe.

| Serie | Slug | Verlag |
| ----- | ---- | ------ |
| Maddrax – Die dunkle Zukunft der Erde | `maddrax` | Bastei Lübbe |
| Geisterjäger John Sinclair | `john-sinclair` | Bastei Lübbe |

John Sinclair verwendet außerdem Cover der Reihe „Gespenster-Krimi“ von Bastei Lübbe. Dort erschienen die Romane,
mit denen die 2. bis 5. Auflage beginnen, zum ersten Mal.

Ohne Eintrag in dieser Tabelle werden keine Cover importiert:

- Der Adapter einer Serie erlaubt Cover erst mit `covers_permitted() -> true`. Ohne diese
  Angabe gilt eine Serie als nicht freigegeben.
- Metadaten nicht freigegebener Serien werden trotzdem vollständig importiert. Jedes Heft
  erhält den Coverstatus `not_permitted`, und der Lauf meldet eine einzige Warnung.
- Wird eine Freigabe zurückgenommen, entfernt der nächste Import die gespeicherten Cover der
  Serie. Hefte und Sammlungsdaten bleiben erhalten.

Ein Test vergleicht die Adapter mit dieser Tabelle. Bei weiteren Serien von Bastei Lübbe
genügt eine neue Zeile. Für Serien anderer Verlage muss vorher eine eigene Freigabe oder
andere Rechtsgrundlage hier beschrieben sein.

Der Verlagsname lautet bei allen Bastei-Serien einheitlich „Bastei Lübbe“.

## Serienlogos

LILLY darf die Logos sämtlicher unterstützter Serien verwenden, unabhängig vom Verlag
(bestätigt vom Projektinhaber am 26.12.2026). Das schließt die Cover dieser Serien nicht ein.

| Serie | Slug | Quelldatei | Hintergrund | Variante |
| ----- | ---- | ---------- | ----------- | -------- |
| Maddrax – Die dunkle Zukunft der Erde | `maddrax` | <https://de.maddraxikon.com/images/c/ce/LogoMX13.png> | dunkel | – |
| Geisterjäger John Sinclair | `john-sinclair` | <https://www.gruselroman-wiki.de/images/a/a7/JS-logo.png> | dunkel | 1. Auflage |

### Neues Logo aufnehmen

1. Quelldatei prüfen: vollständiger, lesbarer Schriftzug, kein Ausschnitt aus einem Cover.
2. Leere Ränder entfernen und das Logo ohne Verzerrung mittig auf eine transparente Fläche
   von 640 × 256 Pixeln setzen. Als WebP unter `frontend/static/series-logos/<slug>.webp`
   speichern.
3. Eintrag in `importer-adapters/src/series_media.rs` ergänzen. `backdrop` legt fest, ob das
   Logo in beiden Themes auf dunklem oder hellem Grund steht.
4. Zeile in der Tabelle oben ergänzen. Ein Test prüft Eintrag, Datei und Bildgröße.

Logos werden ausschließlich von LILLY selbst ausgeliefert. Browser rufen nie die Quellseite
auf. Serien ohne Logo zeigen ein Monogramm.
