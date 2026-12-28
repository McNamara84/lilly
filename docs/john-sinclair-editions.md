# Belege: Auflagen von John Sinclair

Stand: 27.12.2026. Dieses Dokument belegt die Regeln, nach denen LILLY die 2. bis 5. Auflage von „Geisterjäger John
Sinclair“ aus der 1. Auflage ableitet (`DI-043`). Die Regeln selbst stehen in
[`editions.rs`](../importer-adapters/src/adapters/john_sinclair/editions.rs), das Ergebnis der Vollständigkeitsprüfung im
[Prüfbericht](import-audits/john-sinclair.md).

**Ergebnis:** Alle vier Auflagen sind belegt, auch die Doppelbände. Keine Stichprobe widerspricht den Regeln.

- [Umfang und Erkennungsmerkmale](#umfang-und-erkennungsmerkmale)
- [Regeln](#regeln)
- [Quellen](#quellen)
- [Vergleich aller Bandnummern](#vergleich-aller-bandnummern)
- [Geprüfte Titelbilder](#geprüfte-titelbilder)
- [Geklärte Punkte](#geklärte-punkte)
- [Auffälligkeiten in den Quellen](#auffälligkeiten-in-den-quellen)

## Umfang und Erkennungsmerkmale

| Auflage | Bände | Zeitraum | Hefte | Daran zu erkennen |
|---|---|---|---:|---|
| 2. | 1–749 | 25.08.1980–26.06.1990 und 11.06.1996–19.03.2002 | 749 | grüner Rand, ab Band 500 schwarzer Rand mit Aufdruck „2. Auflage“ |
| 2., Sammler-Ausgabe | 750–825, Doppelbände | 26.03.2002–26.08.2003 | 38 | Aufdruck „Sammler-Ausgabe“ und „2. Auflage“, zwei Nummern, Bild ohne Rand |
| 3. | 1–448 | 12.03.1985–02.07.1996 | 448 | blauer Rand, meist mit Aufdruck „3. Auflage“ |
| 4. | 1–218 | 10.09.1991–02.07.1996 | 218 | weinroter Rand, Aufdruck „4. Auflage“ |
| 5., Sammler-Edition | 1–140 | 09.07.1996–13.11.2001 | 140 | Taschenheft mit Aufdruck „Sammler Edition“, Bild ohne Rand |

Zusammen sind das 1.593 Hefte. Sie enthalten 57 Romane, die in der 1. Auflage fehlen.

**Nicht enthalten:** Band 826–870 der 2. Auflage („John Sinclair Spezial“) mit anderen Geschichten, außerdem
Taschenbücher, Jubiläumsbände, Classics und Sonder-Editionen.

## Regeln

1. **Band 1–50** enthalten die 50 Sinclair-Romane aus der Reihe „Gespenster-Krimi“ in der Reihenfolge ihres Erscheinens.
2. **Ab Band 51** ergibt die Bandnummer minus 50 den Band der 1. Auflage.
3. **Doppelbände 750/751 bis 824/825** der 2. Auflage folgen derselben Zählung mit zwei Romanen je Heft.
4. **Ersatzromane:** In der 4. und 5. Auflage stehen unter 58, 60, 65, 70, 72, 75 und 78 neue Romane von Jason Dark statt
   der ursprünglichen Romane anderer Autoren. Die 2. und 3. Auflage enthalten dort noch die ursprünglichen.

## Quellen

| Quelle | Verwendet für |
|---|---|
| Gruselroman-Wiki: [Auflagen](https://www.gruselroman-wiki.de/index.php?title=JS_Die_verschiedenen_Auflagen), [Ersatz-Romane](https://www.gruselroman-wiki.de/index.php?title=JS-Ersatz-Romane) | Import von Titeln und Autoren, Umfang und Zeiträume |
| [romanhefte-info.de](http://www.romanhefte-info.de/d_weitere_johnsinclair2_0000.html): Titellisten und Fotos der Hefte aller vier Auflagen | Unabhängige Gegenprobe: Titellisten und Titelbilder |
| [groschenhefte.net](https://groschenhefte.net/serie/johnsinclair-al2-doppel/) | Zweite Quelle für Zahl und Folge der Doppelbände |
| [Wikipedia](https://de.wikipedia.org/wiki/Geisterj%C3%A4ger_John_Sinclair) | Liste der 50 Romane aus dem Gespenster-Krimi |
| Angaben des Projektinhabers vom 27.12.2026 | Band 12 der 2., Band 55 der 3. und Band 58 der 5. Auflage |

LILLY verlinkt die Fotos nur als Beleg. Sie liegen weder im Projekt noch werden sie importiert. Band 1–50 zeigen
stattdessen das Cover des Gespenster-Krimis aus dem Wiki. Dessen Motiv kann von den Auflagen abweichen.

## Vergleich aller Bandnummern

Die Titelliste von romanhefte-info.de wurde für jede Nummer mit dem abgeleiteten Titel verglichen:

| Auflage | Hefte | Gleicher Titel | Nur andere Schreibweise | Widerspruch |
|---|---:|---:|---:|---:|
| 2. | 787 | 728 | 59 | 0 |
| 3. | 448 | 413 | 35 | 0 |
| 4. | 218 | 206 | 12 | 0 |
| 5. | 140 | 134 | 6 | 0 |

Unter „andere Schreibweise“ fallen Bindestriche, Artikel und Tippfehler der Liste. Größere Abweichungen wurden am Titelbild
geprüft: Die Liste nennt zum Beispiel für einzelne Bände einen falschen Titel, während auf dem Heft der abgeleitete steht.

## Geprüfte Titelbilder

Auf jedem Bild wurden aufgedruckte Nummer und Titel abgelesen. Beide stimmen in allen Fällen mit der Regel überein.
„Zufällig“ kennzeichnet je Auflage fünf Bände, die vorab per Zufallsgenerator gezogen wurden.

### 2. Auflage

| Band | Roman | Herkunft | Auswahl |
|---|---|---|---|
| [1](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_001_300.jpg) | „Die Nacht des Hexers“ | Gespenster-Krimi 1 | fest |
| [12](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_012_300.jpg) | „Die teuflischen Schädel“ | Gespenster-Krimi 66 | fest |
| [38](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_038_300.jpg) | „Der Unheimliche von Dartmoor“ | Gespenster-Krimi 163 | fest |
| [50](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_050_300.jpg) | „Die Rache des Kreuzritters“ | Gespenster-Krimi 215 | fest |
| [51](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_051_300.jpg) | „Im Nachtclub der Vampire“ | 1. Auflage, Band 1 | fest |
| [58](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_058_300.jpg) | „Der Vulkanteufel von Hawaii“ | 1. Auflage, Band 8 | fest |
| [204](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_204_300.jpg) | „Desteros Rache“ | 1. Auflage, Band 154 | zufällig |
| [228](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_228_300.jpg) | „Der grüne Dschinn“ | 1. Auflage, Band 178 | zufällig |
| [437](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_437_300.jpg) | „Satans Killerhai“ | 1. Auflage, Band 387 | zufällig |
| [517](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_517_300.jpg) | „Der Nebelmörder“ | 1. Auflage, Band 467 | zufällig |
| [603](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_603_300.jpg) | „Totenlade mit dem Satan“ | 1. Auflage, Band 553 | zufällig |
| [749](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_749_300.jpg) | „Das Erwachen der Hexe“ | 1. Auflage, Band 699 | fest |
| [750/751](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_750_300.jpg) | „Assungas Zaubermantel“ und „Draculas Blutgemach“ | 1. Auflage, Band 700 und 701 | fest |
| [752/753](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_752_300.jpg) | „Die Nacht der bösen Frauen“ und „Die Insel des Kopfjägers“ | 1. Auflage, Band 702 und 703 | fest |
| [800/801](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_800_300.jpg) | „Ich bin dein Henker, Sinclair!“ und „Gespenster der Nacht“ | 1. Auflage, Band 750 und 751 | fest |
| [824/825](http://www.romanhefte-info.de/bilderweitere8/johnsinclair2_824_300.jpg) | „Baphomets böse Brut“ und „Lady Luzifer“ | 1. Auflage, Band 774 und 775 | fest |

### 3. Auflage

| Band | Roman | Herkunft | Auswahl |
|---|---|---|---|
| [1](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_001_300.jpg) | „Die Nacht des Hexers“ | Gespenster-Krimi 1 | fest |
| [12](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_012_300.jpg) | „Die teuflischen Schädel“ | Gespenster-Krimi 66 | fest |
| [25](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_025_300.jpg) | „Wenn der Werwolf heult...“ | Gespenster-Krimi 117 | zufällig |
| [38](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_038_300.jpg) | „Der Unheimliche von Dartmoor“ | Gespenster-Krimi 163 | fest |
| [50](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_050_300.jpg) | „Die Rache des Kreuzritters“ | Gespenster-Krimi 215 | fest |
| [51](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_051_300.jpg) | „Im Nachtclub der Vampire“ | 1. Auflage, Band 1 | fest |
| [55](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_055_300.jpg) | „Der Mörder mit dem Januskopf“ | 1. Auflage, Band 5 | fest |
| [58](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_058_300.jpg) | „Der Vulkanteufel von Hawaii“ | 1. Auflage, Band 8 | fest |
| [213](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_213_300.jpg) | „Der Zombie-Bus“ | 1. Auflage, Band 163 | zufällig |
| [226](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_226_300.jpg) | „Der Pestvogel“ | 1. Auflage, Band 176 | zufällig |
| [370](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_370_300.jpg) | „Der Fluch von Babylon“ | 1. Auflage, Band 320 | zufällig |
| [420](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_420_300.jpg) | „Alptraum-Comic“ | 1. Auflage, Band 370 | zufällig |
| [448](http://www.romanhefte-info.de/bilderweitere8/johnsinclair3_448_300.jpg) | „Die Töchter von Atlantis“ | 1. Auflage, Band 398 | fest |

### 4. Auflage

| Band | Roman | Herkunft | Auswahl |
|---|---|---|---|
| [1](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_001_300.jpg) | „Die Nacht des Hexers“ | Gespenster-Krimi 1 | fest |
| [12](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_012_300.jpg) | „Die teuflischen Schädel“ | Gespenster-Krimi 66 | fest |
| [38](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_038_300.jpg) | „Der Unheimliche von Dartmoor“ | Gespenster-Krimi 163 | fest |
| [50](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_050_300.jpg) | „Die Rache des Kreuzritters“ | Gespenster-Krimi 215 | fest |
| [51](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_051_300.jpg) | „Im Nachtclub der Vampire“ | 1. Auflage, Band 1 | fest |
| [58](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_058_300.jpg) | „Das Drachenpaar“ | Ersatzroman | fest |
| [60](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_060_300.jpg) | „Die Skelett-Vampire“ | Ersatzroman | fest |
| [65](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_065_300.jpg) | „Grauen in vier Wänden“ | Ersatzroman | fest |
| [70](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_070_300.jpg) | „Voodoo-Liebe“ | Ersatzroman | fest |
| [72](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_072_300.jpg) | „Das Horror-Spielzeug“ | Ersatzroman | fest |
| [75](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_075_300.jpg) | „Der Satanist“ | Ersatzroman | fest |
| [78](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_078_300.jpg) | „Das Gas-Gespenst“ | Ersatzroman | fest |
| [83](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_083_300.jpg) | „Der Pfähler“ | 1. Auflage, Band 33 | zufällig |
| [159](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_159_300.jpg) | „Verlies der Angst“ | 1. Auflage, Band 109 | zufällig |
| [172](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_172_300.jpg) | „Der Knochenthron“ | 1. Auflage, Band 122 | zufällig |
| [193](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_193_300.jpg) | „Die Schöne aus dem Totenreich“ | 1. Auflage, Band 143 | zufällig |
| [216](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_216_300.jpg) | „Die Dämonenkatze“ | 1. Auflage, Band 166 | zufällig |
| [218](http://www.romanhefte-info.de/bilderweitere8/johnsinclair4_218_300.jpg) | „Die Teufels-Dschunke“ | 1. Auflage, Band 168 | fest |

### 5. Auflage

| Band | Roman | Herkunft | Auswahl |
|---|---|---|---|
| [1](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE001_300.jpg) | „Die Nacht des Hexers“ | Gespenster-Krimi 1 | fest |
| [12](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE012_300.jpg) | „Die teuflischen Schädel“ | Gespenster-Krimi 66 | fest |
| [26](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE026_300.jpg) | „Die Geisterhöhle“ | Gespenster-Krimi 120 | zufällig |
| [29](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE029_300.jpg) | „Das Phantom von Soho“ | Gespenster-Krimi 129 | zufällig |
| [34](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE034_300.jpg) | „Der Voodoo-Mörder“ | Gespenster-Krimi 148 | zufällig |
| [38](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE038_300.jpg) | „Der Unheimliche von Dartmoor“ | Gespenster-Krimi 163 | fest |
| [50](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE050_300.jpg) | „Die Rache des Kreuzritters“ | Gespenster-Krimi 215 | fest |
| [51](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE051_300.jpg) | „Im Nachtclub der Vampire“ | 1. Auflage, Band 1 | fest |
| [58](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE058_300.jpg) | „Das Drachenpaar“ | Ersatzroman | fest |
| [60](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE060_300.jpg) | „Die Skelett-Vampire“ | Ersatzroman | fest |
| [65](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE065_300.jpg) | „Grauen in vier Wänden“ | Ersatzroman | fest |
| [70](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE070_300.jpg) | „Voodoo-Liebe“ | Ersatzroman | fest |
| [72](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE072_300.jpg) | „Das Horror-Spielzeug“ | Ersatzroman | fest |
| [75](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE075_300.jpg) | „Der Satanist“ | Ersatzroman | fest |
| [77](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE077_300.jpg) | „Das Leuchturm-Monster“ | 1. Auflage, Band 27 | zufällig |
| [78](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE078_300.jpg) | „Das Gas-Gespenst“ | Ersatzroman | fest |
| [98](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE098_300.jpg) | „Ausflug ins Jenseits“ | 1. Auflage, Band 48 | zufällig |
| [140](http://www.romanhefte-info.de/bilderweitere5/JohnSinclairSE140_300.jpg) | „Jagd auf die Dämonenwölfe“ | 1. Auflage, Band 90 | fest |
Zusätzlich wurden rund 50 weitere Titelbilder angesehen, vor allem dort, wo die Titelliste abweicht. Auch sie bestätigen
die Regeln.

## Geklärte Punkte

| Frage | Ergebnis |
|---|---|
| Gilt die Verschiebung um 50 auch für die Doppelbände? | Ja. Die Titelbilder von 750/751, 752/753, 800/801 und 824/825 zeigen genau die erwarteten Romane; zwei Quellen nennen übereinstimmend 38 Doppelbände. Sie sind enthalten. |
| Übernimmt die 5. Auflage alle Ersatzromane der 4.? | Ja, alle sieben Titelbilder zeigen den neuen Roman. |
| Wann erschienen Band 75 und 78 der 4. Auflage? | Ungeklärt. Das Wiki nennt für beide den 02.11.1993, zum Wochenrhythmus passen 05.10. und 26.10.1993. Hefte weiterer Auflagen haben in LILLY kein Datum, deshalb wird keines dieser Daten angezeigt. |
| Haben spätere Auflagen andere Titel? | Nein. Es gibt nur abweichende Schreibweisen, siehe unten. LILLY zeigt den Titel der Erstveröffentlichung. |

## Auffälligkeiten in den Quellen

- **Falsche Zählung im Wiki:** Die Seiten der Gespenster-Krimis nennen, der wievielte Sinclair-Roman es ist. Das passt nicht
  zu den Titelbildern: „Der Unheimliche von Dartmoor“ (GK 163) steht dort auf Platz 12 statt 38, deshalb zählen die Seiten
  zu Band 12 bis 37 um eins zu hoch. „Flugvampire greifen an“ (GK 205) steht auf Platz 38 statt 48. Der Import übernimmt
  diese Angabe nicht.
- **Keine eigenen Seiten für die Ersatzromane:** Im Wiki stehen die sieben Romane nur in der Übersicht. Der Import liest
  Titel und Autor dort und verweist auf diese Seite.
- **Doppelte Nummern:** Eine zweite Reihe „Gespenster-Krimi“ von 2018 verwendet im Wiki dieselben Kürzel. Der Import nennt
  deshalb die vollständigen Seitentitel.
- **Schreibweisen:** Auf dem Heft steht bei Band 326 der 2. Auflage „Die Phantome vom Gespenster-Kreuz“ (Wiki: „Das Phantom
  …“), bei Band 552 „Die Disco-Hexe Tessy“ (Wiki: „Disco-Hexe Tessy“) und bei Band 77 der 5. Auflage „Leuchtturm“ (Wiki:
  „Leuchturm“).
- **Rand der 5. Auflage:** Das Wiki nennt einen schwarzen Rand. Die Titelbilder der Taschenhefte haben keinen.
