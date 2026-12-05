const KEY = 'tennis-reaktion-settings-v1';

export const DEFAULT_SETTINGS = {
  sound: true,
  voice: true,
  rounds: 6, // Durchgänge pro Satz (5-10-5)
  commandRounds: 12, // Befehle pro Satz
  decoyRounds: 16, // Aufgaben pro Satz (Reaktionsdrill)
  decoyBlock: 5, // Pause nach so vielen Aufgaben (0 = keine)
  decoyRest: 45, // Länge dieser Pause (s)
  decoyStop: true, // rote Aufgaben: nichts tun
  decoyFlip: true, // Fake-Signale: Grün kippt auf Rot
  decoyBrake: true, // Abbremsen: im Lauf kommt STOPP
  brakeRounds: 5, // Stopp-Drill aus dem Sprint-Block
  spiderRounds: 3, // Durchgänge pro Satz (Spider)
  rest: 60, // Pause nach jedem Durchgang 5-10-5 (s), 0 = aus
  spiderRest: 60, // Pause nach jedem Durchgang Spider (s)
  spiderRandom: true, // Reihenfolge der Hütchen zufällig statt klassisch
  splitStep: false, // vor dem Pfeil kommt "Split!"
  splitGap: 0.7, // mittlere Pause zwischen Split und Pfeil (s)
  muted: false, // Stumm-Schalter oben rechts im Drill
  showCamera: false, // Kamerabild nach der Kalibrierung anzeigen
  debugRecord: false, // ganze Session aufzeichnen (Video + Protokoll), nur lokal, zur Fehlersuche
  minDelay: 1.5,
  maxDelay: 3.5,
  cmdLeft: true,
  cmdRight: true,
  cmdFront: true,
};

export function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* privater Modus o. Ä.: Einstellungen gelten dann nur für diese Sitzung */
  }
}

const CAL_KEY = 'tennis-reaktion-calibration-v1';
export function loadCalibration() {
  try {
    return JSON.parse(localStorage.getItem(CAL_KEY) || 'null');
  } catch {
    return null;
  }
}
export function saveCalibration(c) {
  try {
    localStorage.setItem(CAL_KEY, JSON.stringify(c));
  } catch {
    /* ignorieren */
  }
}
