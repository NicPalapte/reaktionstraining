// Debug-Aufnahme: zeichnet die ganze Session auf (Kamerabild + Protokoll pro Bild), nur lokal.
// Gespeichert wird immer nur die letzte Session (IndexedDB, Store "debug", Schlüssel "last").
// Export: Video + JSON, Auswertung mit tools/spider_debug.py.
//
// Protokoll (JSON):
//   frames: [t, x, y, s, dx, r, state, zone, hand, head, bend]   t = ms seit Videostart; x, y, s = Rohwerte der Erkennung
//           (x gespiegelt wie in pose.js)
//           (null = niemand erkannt); dx, r = Eingabe der Engine; zone = 1/0 in der Mittelzone (nur Spider, sonst null)
//           hand, head = Bücken-Merkmale aus pose.js; bend = 1/0 gebückt laut Engine (nur Spider)
//   events: [t, name, data]                 alle Engine-Ereignisse, dazu "ref" (neue Startposition) und "phase"
//   params, cal, settings, kind, video {mime, t0}

const MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const BITRATE = 700_000; // ca. 5 MB pro Minute
const MAX_VIDEO_MS = 25 * 60 * 1000; // danach nur noch Protokoll (Speicher auf dem Handy)
const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);

export class DebugRecorder {
  constructor({ kind, stream = null, cal = null, settings = {} }) {
    this.kind = kind;
    this.stream = stream;
    this.t0 = performance.now();
    this.chunks = [];
    this.rec = null;
    this.mime = null;
    this.frames = [];
    this.events = [];
    this.lastRef = null;
    this.params = null;
    this.cal = cal;
    this.settings = settings;
    this.created_at = new Date().toISOString();
  }

  start() {
    if (!this.stream || typeof MediaRecorder === 'undefined') return;
    this.mime = MIMES.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
    try {
      this.rec = new MediaRecorder(this.stream, { ...(this.mime ? { mimeType: this.mime } : {}), videoBitsPerSecond: BITRATE });
    } catch (e) {
      console.warn('Debug-Aufnahme: MediaRecorder nicht verfügbar', e);
      this.rec = null;
      return;
    }
    this.mime = this.rec.mimeType || this.mime || 'video/webm';
    this.rec.ondataavailable = (e) => e.data?.size && this.chunks.push(e.data);
    // Zeitbezug: Protokollzeiten zählen ab dem Start der Videoaufnahme
    this.rec.onstart = () => (this.t0 = performance.now());
    this.t0 = performance.now();
    this.rec.start(1000);
    this.timer = setTimeout(() => this.stopVideo(), MAX_VIDEO_MS);
  }

  rel(t) {
    return Math.round(t - this.t0);
  }

  setCal(cal) {
    this.cal = cal;
  }

  /** Pro Kamerabild: raw = Pose-Probe oder null, sample = Engine-Eingabe oder null, eng = Engine (optional). */
  frame(t, raw, sample, eng, phase) {
    if (eng && !this.params && eng.p) this.params = { ...eng.p };
    if (eng?.start0 && eng.start0 !== this.lastRef) {
      this.lastRef = eng.start0;
      this.event(t, 'ref', { dx: r3(eng.start0.dx), r: r3(eng.start0.r) });
    }
    let zone = null;
    if (sample && eng?.zone && eng.state === 'back') zone = eng.zone(sample).inside ? 1 : 0;
    this.frames.push([
      this.rel(t),
      raw ? r3(raw.x) : null,
      raw ? r3(raw.y) : null,
      raw ? Math.round(raw.s * 10) / 10 : null,
      sample ? r3(sample.dx) : null,
      sample ? r3(sample.r) : null,
      eng?.state ?? phase ?? null,
      zone,
      raw?.b?.hand ?? null,
      raw?.b?.head ?? null,
      eng && 'bent' in eng ? (eng.bent ? 1 : 0) : null,
    ]);
  }

  event(t, name, data) {
    this.events.push([this.rel(t), name, data ?? null]);
  }

  stopVideo() {
    clearTimeout(this.timer);
    if (!this.rec || this.rec.state === 'inactive') return Promise.resolve();
    return new Promise((resolve) => {
      this.rec.onstop = () => resolve();
      try {
        this.rec.stop();
      } catch {
        resolve();
      }
    });
  }

  async finish() {
    await this.stopVideo();
    const video = this.chunks.length ? new Blob(this.chunks, { type: this.mime }) : null;
    this.chunks = [];
    const log = {
      version: 1,
      kind: this.kind,
      created_at: this.created_at,
      ua: navigator.userAgent,
      params: this.params,
      cal: this.cal,
      settings: this.settings,
      video: video ? { mime: this.mime, bytes: video.size } : null,
      frame_cols: ['t', 'x', 'y', 's', 'dx', 'r', 'state', 'zone', 'hand', 'head', 'bend'],
      frames: this.frames,
      events: this.events,
    };
    return { id: 'last', created_at: this.created_at, kind: this.kind, video, log };
  }
}

/** Dateiendung zum MIME-Typ. */
export const videoExt = (mime = '') => (mime.includes('mp4') ? 'mp4' : 'webm');
