# Tennis Reaktionstraining

PWA für das iPhone. Die Frontkamera erkennt, wann du in der Mitte bereit stehst, und gibt dann ein Signal.
Alles läuft im Browser, die Kamerabilder verlassen das Gerät nicht. Keine Build-Schritte, keine Abhängigkeiten.

## Übungen

**5-10-5 Shuffle.** Du stehst auf der Mittellinie. Nach einer zufälligen Pause erscheint ein Pfeil nach links oder rechts.
Du läufst zu dieser Seite, dann zur Gegenseite und zurück durch die Mitte. Die Zeit stoppt, wenn du **zum zweiten Mal
die Mitte querst**. Du darfst dabei aus dem Bild laufen. Gespeichert werden Reaktionszeit (Pfeil bis Bewegungsbeginn),
Laufzeit (Bewegungsbeginn bis Ziel), Gesamtzeit (Pfeil bis Ziel), die Zeit bis zur ersten Querung und die Richtung.
Nicht gewertet werden Fehlstart, falsche Richtung, geratene Starts (Reaktion unter 100 ms) und Läufe, bei denen du
auf einer Seite nicht mindestens ca. 1,5 m von der Mitte weg warst.

**Richtungsbefehle.** Links, rechts oder vorne, jeweils nach einer zufälligen Pause. Der nächste Befehl kommt erst,
wenn du wieder ruhig in der Mitte stehst. Keine Zeitmessung, gespeichert werden nur Anzahl und Dauer der Einheit.

## Aufbau

- iPhone im **Hochformat** auf Hüfthöhe, Bildschirm zu dir, genau vor der Mittellinie, etwa 5 m entfernt.
  Die Mitte der Linie muss gut zu sehen sein. Die äußeren Linien müssen nicht im Bild sein.
- Kalibrierung ohne Tasten: auf der Mittellinie 1,5 s still stehen, ein Ton bestätigt. Die App misst in Rumpflängen
  (ca. 0,5 m) und funktioniert daher bei verschiedenen Abständen. Sie warnt, wenn das Gerät nicht mittig steht
  oder du sehr klein im Bild bist.
- Markiere Mitte und beide Linien auf dem Platz. Die App prüft die Wendepunkte nicht genau, die Strecke bestimmst du.
- Bildschirm bleibt an (Wake Lock). Gerät nicht sperren. Gute Beleuchtung, nicht gegen die Sonne filmen.

## Ausprobieren

1. **Ohne Kamera am Rechner:** `python3 -m http.server 8000` im Ordner, dann `http://localhost:8000/?sim=1` öffnen.
   Der Simulationsmodus lässt einen virtuellen Athleten laufen und zeigt die komplette Bedienung.
2. **Auf dem iPhone:** Die Kamera geht nur über HTTPS, zum Beispiel über GitHub Pages
   (Settings > Pages > Branch `main`, Ordner `/ (root)`).
3. Adresse in Safari öffnen, Teilen > „Zum Home-Bildschirm". Danach startet sie wie eine App.
   Beim ersten Start lädt die App die Erkennung (ca. 10 MB), danach läuft sie auch offline.

Optional für maximale Robustheit: `pose_landmarker_lite.task` von
`https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`
nach `models/` legen. Dann wird das Modell von deiner eigenen Adresse geladen.

## Tests

`node --test tests/*.test.mjs` (Node 20 oder neuer). Die Tests lassen simulierte Läufe mit Rauschen durch die
Zustandsmaschinen laufen: Reaktions- und Laufzeit, Läufer außerhalb des Bildes, späte Wiedererkennung am Bildrand,
Fehlstart, falsche Richtung, zu kurze Läufe, Kalibrierung und die Befehlsschleife.

## Genauigkeit

- Die Erkennung arbeitet mit ca. 30 Bildern pro Sekunde. In der Simulation liegt der Fehler typischerweise bei
  ±50 bis 70 ms, bei langsamem Antritt oder starkem Rauschen bei bis zu etwa 100 ms.
- Der Bewegungsbeginn wird aus dem Beschleunigungsverlauf zurückgerechnet und ist die unsicherste Größe. Reaktions- und
  Laufzeit verschieben sich dabei gegenläufig, die **Gesamtzeit (Pfeil bis Ziel)** ist deshalb am genauesten.
- Kritisch ist die zweite Querung: Du kommst aus dem Bild zurück, und die Erkennung muss dich am Rand wiederfinden.
  Die App schätzt den Durchgang dann aus den ersten Bildern nach dem Wiederauftauchen, in der Simulation bleibt der
  Fehler dabei auch bei 500 ms Verzögerung unter etwa 70 ms. Wie schnell die echte Erkennung dich am Rand wiederfindet,
  zeigt sich nur auf dem Gerät.
- Die Reaktionszeit enthält die Latenz von Kamera und Erkennung (grob 50 bis 100 ms). Für den Vergleich über die Zeit
  ist das unproblematisch, mit Stoppuhr-Werten oder Lichtschranken lässt sie sich nicht direkt vergleichen.
- Die Erkennung selbst ist mit echter Kamera noch nicht getestet: Beleuchtung, Abstand und Kleidung beeinflussen sie.

## Debug-Aufnahme

Unter Einstellungen → Debug-Aufnahme lässt sich die ganze Session aufzeichnen: das Kamerabild (MediaRecorder,
ca. 5 MB pro Minute) und pro Bild die erkannten Werte (Rohwerte, dx, r, Zustand der Engine, ob du in der Mittelzone
bist) plus alle Ereignisse. Gespeichert wird nur die letzte Session, lokal in IndexedDB. „Letzte Aufnahme
exportieren“ teilt bzw. lädt Video und Protokoll (JSON).

Auswertung am Rechner:

```
pip install numpy matplotlib opencv-python
python tools/spider_debug.py debug-spider-….json --video debug-spider-….mp4   # --full: ganzes Video annotieren
```

Ergebnis im Ordner `<protokoll>-auswertung/`: `report.md` (je Durchgang und Weg: Zeiten, Erkennungsquote, längste
Lücke, engste Annäherung an die Mittelzone und welches Kriterium gefehlt hat), `timeline.png` (seitliche Lage und
Tiefe mit Zonen, Zuständen, Ereignissen und Erkennungslücken), `fail_XX.png` (Ausschnitt je Fehler) und
`annotated.mp4` (Video der fehlgeschlagenen Durchgänge mit eingeblendeten Werten und Draufsicht).

Spider-Drill: Die Mittelzone für die Rückkehr gilt relativ zur Startposition des jeweiligen Durchgangs
(seitlich ±1 Rumpflänge, perspektivisch korrigiert; Tiefe 0,8 bis 1,2 × r0), nicht zur Kalibrierung. Vorher führte
ein Standpunkt, der im Lauf der Session etwas nach vorne rutscht, nach Wegen nach vorne/schräg zu „Nicht zurück in
die Mitte“, weil die feste Grenze r ≤ 1,15 bei 3 m Abstand nur ca. 40 cm Spielraum ließ.

Bücken als Indiz (alle Hütchen): `pose.js` liefert zusätzlich `hand` (tiefstes Handgelenk unter dem Knie) und `head`
(Nase über der Schulterlinie), beides in Rumpflängen. Gebückt heißt hand ≥ 0,3 oder head ≤ 0,1, drei Bilder in Folge.
Das zählt als „Hütchen erreicht“, wenn du dich in diesem Weg schon ein Stück in die richtige Richtung bewegt hast
(seitlich ≥ 0,7 Rumpflängen, vorne r/r0 ≥ 1,08, schräg eins von beiden), und frühestens 300 ms nach dem Pfeil.
Beim Bücken zum Gerät hin wird der Rumpf im Bild kürzer und r fällt; damit das nicht als Rückkehr in die Mitte zählt,
ist die Mitte gesperrt, solange du gebückt bist (höchstens 1,2 s, damit Hände auf den Knien in der Mitte nichts
blockieren). Wie das Hütchen erkannt wurde (Tiefe, seitlich, aus dem Bild, Bücken), steht im Ereignis `reached` und
im Report der Debug-Auswertung.

## Supabase später

`supabase/schema.sql` enthält Tabellen und Row-Level-Security (jeder sieht nur seine Zeilen). Dazu kommen ein
`SupabaseStore` in `js/storage.js` mit derselben Schnittstelle wie `LocalStore` (addTrial, addSession, listTrials,
listSessions, deleteAll, exportCSV) und eine Login-Seite (Magic Link). Die Oberfläche bleibt unverändert.

## Dateien

```
index.html, styles.css, manifest.webmanifest, sw.js
js/app.js              Oberfläche, Ablauf, Verlauf
js/shuffle-engine.js   Zustandsmaschine 5-10-5 (Zeitmessung)
js/command-engine.js   Zustandsmaschine Richtungsbefehle
js/calibration.js      freihändige Kalibrierung der Mitte
js/pose.js             Kamera + MediaPipe Pose Landmarker
js/storage.js          IndexedDB, CSV-Export
js/chart.js            Verlaufsdiagramm
js/strength-plan.js    Plan prüfen und laden, Tauschen, Plan-Import mit Abgleich
plans/                 Plan-Vorlagen als JSON (ohne eigene Werte)
js/strength-ui.js      Krafttraining-Oberfläche mit Tausch-Dialog
js/library.js          Übungsbibliothek (Ausführung, Merkpunkte, Nutzen für Tennis)
js/library-ui.js       Bibliothek-Tab mit Suche und Kategorien
docs/                  Trainingswissen, Umbauplan Off Season, Navigations-Mockup
js/sim-*.js            Simulationsmodus (?sim=1) und Test-Läufe
js/debug-recorder.js   Debug-Aufnahme (Video + Protokoll der letzten Session)
tools/spider_debug.py  Auswertung einer Debug-Aufnahme (Report, Plots, annotiertes Video)
tests/                 Logiktests
```

## Konto und Cloud-Abgleich (optional)

Unter Einstellungen → Konto kann man sich mit E-Mail und Passwort anmelden (Supabase). Die App arbeitet weiter zuerst lokal;
mit Konto werden Zeiten zusätzlich hochgeladen und Zeiten anderer Geräte geladen (Abgleich über die Zeilen-ID, `js/cloud.js`).
Projekt-URL und publishable Key stehen in `js/config.js` (dürfen öffentlich sein, Schutz über Row Level Security,
Tabellen siehe `supabase/schema.sql`). „Alles löschen“ löscht bei angemeldetem Konto auch in der Cloud.

## Reaktionsdrill, Splitstep und Reaktionsspiel

- **Reaktionsdrill** (Platz, mit Kamera, `js/decoy-engine.js`, ersetzt Richtungsbefehle und Kreuzvorhaben): Pfeil links/rechts/vorne = loslaufen
  und zurück (Reaktionszeit wird geschätzt), rot = nichts tun, optional kippt Grün nach 0,2–0,4 s auf Rot (Fake). Rote Aufgaben,
  Fake-Signale und Splitstep lassen sich in den Einstellungen schalten. **Splitstep:** erst „Split!“ (Ton, Sprache, Anzeige), nach kurzer
  Pause der Pfeil; gemessen wird ab dem Pfeil, Losrennen vor dem Pfeil ist ein Fehlstart.
  Das Kamerabild ist nach der Kalibrierung ausgeblendet (Einstellung „Kamerabild im Drill anzeigen“), ein Punkt zeigt die Erkennung. Gespeichert wird pro Aufgabe richtig/falsch
  (`reason` = `go`, `stop`, `flip`, `brake` bzw. `typ:fehler`).
  **Abbremsen** (`brake`, schaltbar): grüner Pfeil links/rechts, nach 0,4–0,6 m kommt „STOPP“; gemessen werden Bremszeit
  (STOPP bis Stand, gespeichert in `run_ms`) und Bremsweg (Satz-`meta.brake_cm`), wenn du im Bild stoppst (Gerät 6–7 m entfernt).
  Läufst du nach STOPP aus dem Bild (Ansage über Kopfhörer), zählt die Aufgabe als gestoppt, aber ohne Messung.
  Der **Stopp-Drill** aus dem Sprint-Block ist derselbe Drill nur mit Abbremsen (`meta.preset = 'brake'`).
- **Spider-Drill** (mit Kamera, `js/spider-engine.js`, Übung `spider_drill`): fünf Hütchen im Halbkreis (links, vorne-links, vorne,
  vorne-rechts, rechts), nach jedem zurück durch die Mitte. Ein Weg zählt, wenn du weit genug in die Richtung läufst oder dorthin
  aus dem Bild verschwindest; „vorne“ wird über den Abstand zur Kamera erkannt. Zeit vom ersten Pfeil bis zur Rückkehr nach dem
  fünften Hütchen, dazu Zeiten je Hütchen. Reihenfolge klassisch oder zufällig.
- **Reaktionsspiel** (Couch, ohne Kamera, `js/couch-engine.js`): links/rechts/vorne antippen. Grün = tippen, Rot = nicht tippen,
  Grün-zu-Rot = nicht reinfallen, Blau = Fake (ignorieren, danach kommt oft gleich der echte Pfeil). 3 Leben, Punkte mit Serien-Bonus,
  alle 8 Treffer ein Level (schneller, mehr Täuschungen). Interne Übungsnamen: `decoy_court`, `decoy_couch`.
- Supabase: Wer `schema.sql` schon vorher ausgeführt hat, führt einmal `supabase/migration-4-spider.sql` aus (enthält auch die Spiele aus Migration 2).

## Krafttraining

- **Der Plan ist kein Code**, sondern ein JSON-Dokument je Nutzer (Zeile `plan` im Store `strength`, wird mit dem Konto
  abgeglichen). Übungen im Plan verweisen nur auf IDs der Übungsbibliothek (`ex`), optional mit eigenem Anzeigenamen, Vorgabe und
  `id` für Varianten. Übungen, die nicht in der Bibliothek stehen, bringt der Plan unter `exercises` mit (id, name und Pflicht-
  Beschreibung `desc`, optional cat, equip, cues, why); sie erscheinen dann unter „Eigene Übungen“ bzw. ihrer Kategorie. Format und Felder stehen oben in `js/strength-plan.js`, Vorlagen in `plans/`. Ohne Plan zeigt der Tab
  „Plan importieren“ und „Vorlage Wintertraining 26/27“. Bestehende Daten ohne Plan bekommen einmalig den bisher eingebauten
  Plan (`plans/wintertraining-26-27-alt.json`).
- Tab **Kraft** (`js/strength-ui.js`): **Workouts:** Phase → Woche (DL = Deload) → Einheit (A, B, C, Sprint; ab P5 Kraft 1/2, Erhalt 1/2), bewusst ohne Wochentag.
  Je Übung und Woche Wert, Wdh und Notiz, dazu „Zuletzt“ aus der Vorwoche und der Verlauf. Gym-Einheiten enthalten Aufwärmen
  (Tennisball, Außenrotation), Schulterblatt-Block und Dehnen danach. Pro Woche: Morgen-Routine /7, Ellbogen /10 (über 3 wird
  gewarnt), Ausdauer bzw. Aufschläge. Die Sprint-Einheit hat Aufwärmen und alle Übungen mit Vorgabe und „So geht’s“; 5-10-5, Spider, Stopp-Drill und Reaktionsdrill starten direkt von dort, die Werte der Woche lassen sich übernehmen.
- **Physio & Dehnen:** eigene Kategorie mit Wochentagen, Abhaken pro Tag.
- Keine eigenen Werte im Code (das Repo ist öffentlich). Einstellungen → Krafttraining: **Exportieren** fragt „Nur Plan“ oder
  „Plan und Werte“. **Importieren** nimmt solche Dateien und reine Plan-Dateien: der Plan aus der Datei ersetzt den bisherigen; wo an
  einer Stelle eine andere Übung steht, fragt die App „hier behalten“ oder „aus der Datei“, für alle Wochen oder nur zukünftige.
  Weichen Werte ab, fragt sie, ob überschrieben wird. Private Dateien gehören nach `private/` (in `.gitignore`). Die
  Kalenderwoche ergibt sich aus dem Datum (W1 = `start` im Plan).
- Gespeichert in IndexedDB (Store `strength`), mit Konto zusätzlich in Supabase: einmal `supabase/migration-3-kraft.sql` ausführen.
  „Alles löschen“ im Verlauf löscht nur die Zeiten, nicht das Krafttraining.
- **Verlauf → Kraft:** Diagramm je Übung über die Trainingswochen (Gewicht, Wdh, bzw. Zeit/Weite), ein Punkt pro Woche, Phasengrenzen
  gestrichelt. Die Zahlen kommen aus dem Freitext (`parseResult`): Gewicht = höchste Zahl vor „kg“ („50 - 45 kg“ = 50),
  Wdh aus dem Feld Wdh („3 × 8“ = 8, „8, 8, 6“ = Schnitt) oder „10 Wdh“ im Wert, sonst „s“, „cm“ oder „m“.
