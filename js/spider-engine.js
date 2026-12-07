// Spider-Drill mit Kamera: fünf Hütchen im Halbkreis um die Mitte, nach jedem Hütchen zurück durch die Mitte.
//
// Aufbau: Gerät steht vor der Mitte (wie beim 5-10-5), "vorne" ist Richtung Gerät.
// Ziele: left, front-left, front, front-right, right. Klassisch in dieser Reihenfolge, optional zufällig
// (dann ist es zusätzlich ein Reaktionstraining: das nächste Ziel kommt erst, wenn du durch die Mitte bist).
//
// Eingabe pro Kamerabild: update(t, s) mit s = { dx, r } oder null, wie bei ShuffleEngine.
//   dx = seitlich in Rumpflängen (rechts positiv), r = Abstandsverhältnis (> 1 = näher am Gerät)
// Ein Weg zählt als "am Hütchen", wenn du weit genug in die richtige Richtung gelaufen bist
// oder in diese Richtung aus dem Bild verschwindest. Danach zählt die Rückkehr in die Mittelzone.
// Gemessen wird vom ersten Pfeil bis zur Rückkehr nach dem fünften Hütchen.
//
// Die Mittelzone für die Rückkehr bezieht sich auf die Startposition des Durchgangs (start0), nicht auf die
// Kalibrierung: Rutscht der Standpunkt im Lauf der Session etwas nach vorne oder ändert sich die Haltung
// (Rumpflänge im Bild), passt die Zone trotzdem. Seitlich wird dx durch r geteilt (Perspektive: näher am
// Gerät wirkt derselbe Meter größer).
//
// Bücken als Indiz (alle Hütchen): Wer sich am Hütchen bückt und den Boden berührt, ist dort. Die Pose liefert dazu
// s.b = { hand, head } (siehe pose.js): hand = Handgelenk unter dem Knie, head = Nase über den Schultern, beides in
// Rumpflängen. Gebückt zählt als "am Hütchen", wenn du dich schon ein Stück in die richtige Richtung bewegt hast.
// Beim Bücken zum Gerät hin wird der Rumpf im Bild kürzer (r fällt), deshalb zählt die Mitte nicht, solange du am
// Hütchen gebückt bist (höchstens bendBlockMs lang, damit Hände auf den Knien in der Mitte nichts blockieren).
//
// Ereignisse: state, target {target, leg, of}, reached {target, via, ms}, bend {on}, leg {leg, target, ms},
//             result {...}, abort {reason, detail}

import { Ring, median, range } from './util.js';

export const SPIDER_TARGETS = ['left', 'front-left', 'front', 'front-right', 'right'];

export const SPIDER_DEFAULTS = {
  readyDx: 1.0,
  readyLo: 0.8,
  readyHi: 1.25,
  stableMs: 1000,
  stableRange: 0.5,
  minDelayMs: 1500,
  maxDelayMs: 3500,
  falseStartDx: 1.5,
  falseStartR: 0.2,
  random: true,
  sideDx: 2.0, // seitlich (ca. 1 m) weg = Hütchen links/rechts erreicht
  diagDx: 1.0, // schräg: seitlich weniger, die Tiefe ist im Bild ungenau
  frontR: 1.3, // vorne: so viel näher am Gerät
  lostSideDx: 0.5, // verschwindet die Person ab hier seitlich, zählt das als "dort"
  lostFrontR: 1.12, // oder nach vorne (zu nah am Gerät)
  lostMs: 250,
  wrongDx: 1.5, // so weit in die falsche Richtung = falsch gelaufen
  centerDx: 1.0, // Mittelzone für die Rückkehr, seitlich in Rumpflängen um die Startposition
  centerLo: 0.8, // r / r0, relativ zur Startposition
  centerHi: 1.2, // nach vorne: 1,2 sind bei 3 m Abstand ca. 0,5 m, bei 5 m ca. 0,8 m
  centerFrames: 2, // so viele Bilder in Folge in der Zone (gegen Ausreißer)
  legTimeoutMs: 7000,
  lostRunMs: 5000,
  minLegMs: 600, // schneller ist kein echter Weg zum Hütchen und zurück
  resultHoldMs: 4000,
  restMs: 0, // Pause nach einem kompletten Durchgang
  noticeMs: 2500,
  bendHand: 0.3, // Handgelenk so viele Rumpflängen unter dem Knie = gebückt
  bendHead: 0.1, // oder Nase höchstens so viel über den Schultern
  bendFrames: 3, // so viele Bilder in Folge
  bendMinMs: 300, // frühestens so lange nach dem Pfeil
  bendSide: 0.7, // seitlich schon so weit Richtung Hütchen (relativ zum Start, Rumpflängen)
  bendFront: 1.08, // vorne schon so viel näher am Gerät (r / r0, höchster Wert des Wegs)
  bendDiag: 0.4, // schräg: seitlich so weit, oder vorne wie bendFront
  bendBlockMs: 1200, // so lange blockiert Bücken auf dem Rückweg die Mitte höchstens
};

const side = (target) => (target.includes('left') ? -1 : target.includes('right') ? 1 : 0);

export class SpiderEngine {
  constructor({ params = {}, rand = Math.random, onEvent = () => {} } = {}) {
    this.p = { ...SPIDER_DEFAULTS, ...params };
    this.rand = rand;
    this.emit = onEvent;
    this.buf = new Ring(3000);
    this.rbuf = new Ring(3000);
    this.state = 'idle';
    this.t = 0;
    this.clear();
  }

  clear() {
    this.readySince = null;
    this.lostSince = null;
    this.last = null;
    this.planned = null;
    this.order = [];
    this.leg = 0;
    this.legs = [];
    this.tStart = null;
    this.tLeg = null;
    this.reached = false;
    this.holdUntil = null;
    this.start0 = null;
    this.inZone = 0;
    this.closest = null;
    this.bendRun = 0;
    this.bent = false;
    this.legMax = { lat: 0, rel: 1 };
    this.backBendT0 = null;
  }

  setState(s) {
    this.state = s;
    this.emit('state', { state: s });
  }

  start() {
    this.buf.clear();
    this.rbuf.clear();
    this.clear();
    this.setState('wait_center');
  }

  stop() {
    this.clear();
    this.setState('idle');
  }

  /** Reihenfolge eines Durchgangs: klassisch oder zufällig (jedes Hütchen genau einmal). */
  makeOrder() {
    const o = [...SPIDER_TARGETS];
    if (!this.p.random) return o;
    for (let i = o.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [o[i], o[j]] = [o[j], o[i]];
    }
    return o;
  }

  update(t, s) {
    this.t = t;
    const p = this.p;
    if (this.state === 'idle') return;
    if (this.state === 'hold') {
      if (t >= this.holdUntil) {
        this.buf.clear();
        this.rbuf.clear();
        this.clear();
        this.setState('wait_center');
      }
      return;
    }
    const running = this.state === 'out' || this.state === 'back';
    if (running && t - this.tLeg > p.legTimeoutMs) {
      return this.abort(this.reached ? 'Nicht zurück in die Mitte' : 'Hütchen nicht erreicht', this.diagnose());
    }
    this.updateBend(s);
    if (s == null) {
      this.lostSince ??= t;
      this.readySince = null;
      if (this.state === 'out' && t - this.lostSince >= p.lostMs && this.lostToTarget()) this.toBack(t, 'lost');
      if (running && t - this.lostSince > p.lostRunMs) this.abort('Person nicht mehr erkannt');
      else if (this.state === 'countdown' && t - this.lostSince > 1000) this.abort('Person nicht mehr erkannt');
      return;
    }
    this.lostSince = null;
    this.last = s;
    this.buf.push(t, s.dx);
    this.rbuf.push(t, s.r);
    switch (this.state) {
      case 'wait_center':
        return this.onWait(t, s);
      case 'countdown':
        if (Math.abs(s.dx - this.start0.dx) > p.falseStartDx || Math.abs(s.r - this.start0.r) > p.falseStartR) return this.abort('Fehlstart');
        if (t >= this.planned) {
          this.tStart = t;
          this.order = this.makeOrder();
          this.nextLeg(t);
        }
        return;
      case 'out':
        return this.onOut(t, s);
      case 'back': {
        if (this.bendRun > 0) {
          // (noch) am Hütchen gebückt, schon ab dem ersten Bild: r ist verkürzt, die Mitte zählt hier nicht
          this.backBendT0 ??= t;
          if (t - this.backBendT0 < p.bendBlockMs) {
            this.inZone = 0;
            return;
          }
        }
        const z = this.zone(s);
        this.track(z);
        this.inZone = z.inside ? this.inZone + 1 : 0;
        if (this.inZone === 1) this.tZone = t; // gezählt wird ab dem ersten Bild in der Zone
        if (this.inZone >= p.centerFrames) this.onCenter(this.tZone);
        return;
      }
      default:
    }
  }

  onWait(t, s) {
    const p = this.p;
    const ready = Math.abs(s.dx) <= p.readyDx && s.r >= p.readyLo && s.r <= p.readyHi;
    if (!ready) {
      this.readySince = null;
      return;
    }
    this.readySince ??= t;
    if (t - this.readySince < p.stableMs) return;
    if (range(this.buf.since(t - p.stableMs).map((i) => i.v)) > p.stableRange) return;
    this.start0 = { dx: median(this.buf.since(t - p.stableMs).map((i) => i.v)), r: median(this.rbuf.since(t - p.stableMs).map((i) => i.v)) };
    this.planned = t + p.minDelayMs + this.rand() * (p.maxDelayMs - p.minDelayMs);
    this.setState('countdown');
  }

  nextLeg(t) {
    this.tLeg = t;
    this.reached = false;
    this.legMax = { lat: 0, rel: 1 };
    const target = this.order[this.leg];
    this.setState('out');
    this.emit('target', { target, leg: this.leg + 1, of: this.order.length });
  }

  get target() {
    return this.order[this.leg];
  }

  onOut(t, s) {
    const p = this.p;
    const dir = side(this.target);
    const lat = s.dx * dir;
    const z = this.zone(s);
    this.legMax.lat = Math.max(this.legMax.lat, dir ? z.lat * dir : Math.abs(z.lat));
    this.legMax.rel = Math.max(this.legMax.rel, z.rel);
    if (dir === 0) {
      if (s.r >= p.frontR) return this.toBack(t, 'depth');
      if (Math.abs(s.dx) >= p.sideDx + 0.5) return this.wrong();
    } else {
      if (lat <= -p.wrongDx) return this.wrong();
      const need = this.target.startsWith('front') ? p.diagDx : p.sideDx;
      if (lat >= need) return this.toBack(t, 'side');
    }
    if (this.bent && t - this.tLeg >= p.bendMinMs && this.bendPlausible()) return this.toBack(t, 'bend');
  }

  /** Gebückt? Hand deutlich unter dem Knie oder Kopf auf Schulterhöhe, einige Bilder in Folge. */
  updateBend(s) {
    const p = this.p;
    const b = s?.b;
    const raw = !!b && ((b.hand != null && b.hand >= p.bendHand) || (b.head != null && b.head <= p.bendHead));
    this.bendRun = raw ? this.bendRun + 1 : 0;
    const bent = this.bendRun >= p.bendFrames;
    if (bent !== this.bent && (this.state === 'out' || this.state === 'back')) this.emit('bend', { on: bent });
    this.bent = bent;
  }

  /** Bücken zählt nur, wenn du dich schon in Richtung des Hütchens bewegt hast (höchste Werte dieses Wegs). */
  bendPlausible() {
    const p = this.p;
    const m = this.legMax;
    if (this.target === 'front') return m.rel >= p.bendFront && m.lat < p.sideDx;
    if (this.target.startsWith('front')) return m.lat >= p.bendDiag || (m.rel >= p.bendFront && m.lat >= 0);
    return m.lat >= p.bendSide;
  }

  /** Aus dem Bild verschwunden: in Richtung des Hütchens? */
  lostToTarget() {
    const s = this.last;
    if (!s) return false;
    const dir = side(this.target);
    if (dir === 0) return s.r >= this.p.lostFrontR;
    return s.dx * dir >= this.p.lostSideDx || (this.target.startsWith('front') && s.r >= this.p.lostFrontR && s.dx * dir >= 0);
  }

  toBack(t, via) {
    this.reached = true;
    this.inZone = 0;
    this.closest = null;
    this.backBendT0 = null;
    this.emit('reached', { target: this.target, via, ms: Math.round(t - this.tLeg) });
    this.setState('back');
  }

  /**
   * Lage zur Mittelzone, bezogen auf die Startposition.
   * lat = seitlicher Abstand in Rumpflängen (perspektivisch korrigiert), rel = r / r0.
   */
  zone(s) {
    const p = this.p;
    const ref = this.start0 ?? { dx: 0, r: 1 };
    const lat = s.dx / s.r - ref.dx / ref.r;
    const rel = s.r / ref.r;
    const inside = Math.abs(lat) <= p.centerDx && rel >= p.centerLo && rel <= p.centerHi;
    return { lat, rel, inside };
  }

  /** Engste Annäherung an die Mittelzone auf dem Rückweg merken (für die Fehlersuche). */
  track(z) {
    const p = this.p;
    // Überschreitung je Kriterium, in Einheiten der jeweiligen Grenze
    const over = {
      seitlich: Math.max(0, Math.abs(z.lat) - p.centerDx) / p.centerDx,
      vorne: Math.max(0, z.rel - p.centerHi) / (p.centerHi - 1),
      hinten: Math.max(0, p.centerLo - z.rel) / (1 - p.centerLo),
    };
    const score = Math.max(...Object.values(over));
    if (!this.closest || score < this.closest.score) {
      this.closest = { score: +score.toFixed(2), lat: +z.lat.toFixed(2), rel: +z.rel.toFixed(2), miss: Object.keys(over).filter((k) => over[k] > 0) };
    }
  }

  diagnose() {
    return {
      target: this.target,
      leg: this.leg + 1,
      reached: this.reached,
      start0: this.start0 && { dx: +this.start0.dx.toFixed(2), r: +this.start0.r.toFixed(2) },
      closest: this.closest,
      seen: this.last && { dx: +this.last.dx.toFixed(2), r: +this.last.r.toFixed(2) },
    };
  }

  onCenter(t) {
    const ms = Math.round(t - this.tLeg);
    this.legs.push({ target: this.target, ms });
    this.emit('leg', { leg: this.leg + 1, target: this.target, ms });
    this.leg += 1;
    if (this.leg < this.order.length) return this.nextLeg(t);
    const total = Math.round(t - this.tStart);
    const fast = this.legs.find((l) => l.ms < this.p.minLegMs);
    this.emit('result', {
      valid: !fast,
      reason: fast ? 'Zeit unplausibel kurz' : null,
      total_ms: total,
      legs: this.legs,
      order: this.order,
      random: !!this.p.random,
    });
    this.hold(Math.max(this.p.resultHoldMs, this.p.restMs));
  }

  wrong() {
    this.emit('result', { valid: false, reason: 'Falsche Richtung', total_ms: null, legs: this.legs, order: this.order, random: !!this.p.random });
    this.hold(this.p.noticeMs);
  }

  abort(reason, detail = null) {
    this.emit('abort', { reason, detail });
    this.hold(this.p.noticeMs);
  }

  /** Pause nach einem Durchgang vorzeitig beenden. */
  skipRest() {
    if (this.state === 'hold') this.holdUntil = this.t;
  }

  hold(ms) {
    if (this.state === 'idle') return; // im Ergebnis-Handler gestoppt (Satz voll): gestoppt lassen
    this.holdUntil = this.t + ms;
    this.setState('hold');
  }
}
