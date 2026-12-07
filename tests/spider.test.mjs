import test from 'node:test';
import assert from 'node:assert/strict';
import { SpiderEngine, SPIDER_TARGETS } from '../js/spider-engine.js';
import { spiderLegTrajectory } from '../js/sim-trajectory.js';

function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const OUT_M = 2.4;

/** Läufer: bei jedem Ziel einen Weg laufen. pick(target) -> Ziel, das wirklich gelaufen wird. */
function runSpider({ seed = 1, random = true, n = 1, pick = (x) => x, reactS = 0.25 } = {}) {
  const ev = [];
  const eng = new SpiderEngine({ params: { random }, rand: lcg(seed), onEvent: (name, d) => ev.push([name, d]) });
  eng.start();
  const noise = lcg(seed + 5);
  let traj = null;
  let tLeg = 0;
  let truthT = 0; // Wahrheit: Summe der Wege seit dem ersten Pfeil
  const truths = [];
  for (let t = 0; t < 120000 && ev.filter((e) => e[0] === 'result').length < n; t += 33) {
    const s = traj ? traj.sample((t - tLeg) / 1000) : { dx: 0, r: 1, m: 0 };
    const inp = s.r > 1.7 || Math.abs(s.m) > OUT_M ? null : { dx: s.dx + (noise() - 0.5) * 0.06, r: s.r + (noise() - 0.5) * 0.02 };
    const before = ev.length;
    eng.update(t, inp);
    for (const [name, d] of ev.slice(before)) {
      if (name === 'target') {
        if (d.leg === 1) truthT = 0;
        tLeg = t;
        traj = spiderLegTrajectory({ target: pick(d.target), reactS });
        // Wahrheit: Eintritt in die Mittelzone auf dem Rückweg (ohne Rauschen)
        const tr = traj;
        const inZone = (x) => {
          const q = tr.sample(x);
          return Math.abs(q.dx / q.r) <= eng.p.centerDx && q.r >= eng.p.centerLo && q.r <= eng.p.centerHi;
        };
        let x = tr.truth.centerS;
        while (x > 0 && inZone(x)) x -= 0.001;
        truthT += x * 1000;
      }
      if (name === 'result') truths.push(truthT);
      if (name === 'result' || name === 'abort') traj = null;
    }
    if (traj && (t - tLeg) / 1000 > traj.truth.centerS + 2) traj = null;
  }
  return { ev, results: ev.filter((e) => e[0] === 'result').map((e) => e[1]), truths };
}

test('Spider: klassische Reihenfolge, alle fünf Hütchen, Gesamtzeit nahe an der Wahrheit', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const { ev, results, truths } = runSpider({ seed, random: false });
    assert.equal(results.length, 1, JSON.stringify(ev.filter((e) => e[0] !== 'state')));
    const r = results[0];
    assert.equal(r.valid, true, JSON.stringify(r));
    assert.deepEqual(r.order, SPIDER_TARGETS);
    assert.equal(r.legs.length, 5);
    assert.ok(Math.abs(r.total_ms - truths[0]) < 250, `Gesamt ${r.total_ms} vs ${Math.round(truths[0])}`);
    assert.equal(r.legs.reduce((a, l) => a + l.ms, 0), r.total_ms);
  }
});

test('Spider: zufällige Reihenfolge nutzt jedes Hütchen genau einmal', () => {
  const orders = new Set();
  for (let seed = 1; seed <= 5; seed++) {
    const { results } = runSpider({ seed, random: true });
    assert.equal(results[0].valid, true, JSON.stringify(results[0]));
    assert.deepEqual([...results[0].order].sort(), [...SPIDER_TARGETS].sort());
    orders.add(results[0].order.join());
  }
  assert.ok(orders.size > 1, 'Reihenfolge ändert sich');
});

test('Spider: falsche Seite wird erkannt, danach geht es mit einem neuen Durchgang weiter', () => {
  const flip = { left: 'right', right: 'left', 'front-left': 'front-right', 'front-right': 'front-left', front: 'front' };
  const { results } = runSpider({ seed: 2, random: false, pick: (x) => flip[x] });
  assert.equal(results[0].valid, false);
  assert.equal(results[0].reason, 'Falsche Richtung');
  const two = runSpider({ seed: 3, random: false, n: 2, pick: (x) => flip[x] });
  assert.equal(two.results.length, 2, 'zweiter Durchgang startet nach der Pause');
});

test('Spider: Losrennen vor dem ersten Pfeil ist ein Fehlstart', () => {
  const ev = [];
  const eng = new SpiderEngine({ rand: lcg(1), onEvent: (n, d) => ev.push([n, d]) });
  eng.start();
  let t = 0;
  for (; eng.state !== 'countdown'; t += 33) eng.update(t, { dx: 0, r: 1 });
  for (let k = 0; k < 20; k++, t += 33) eng.update(t, { dx: -k * 0.2, r: 1 });
  assert.ok(ev.some(([n, d]) => n === 'abort' && d.reason === 'Fehlstart'));
  assert.ok(!ev.some(([n]) => n === 'target'));
});

test('Spider: Startposition weiter vorne als bei der Kalibrierung, Rückkehr wird trotzdem erkannt', () => {
  // Standpunkt ist im Lauf der Session nach vorne gerutscht: r = 1,2 statt 1,0. Mit der festen Zone (r <= 1,15)
  // wurde die Rückkehr nach vorne/schräg nie gezählt ("Nicht zurück in die Mitte").
  const ev = [];
  const eng = new SpiderEngine({ params: { random: false }, rand: lcg(7), onEvent: (n, d) => ev.push([n, d]) });
  eng.start();
  const R0 = 1.2;
  let traj = null;
  let tLeg = 0;
  for (let t = 0; t < 60000 && !ev.some((e) => e[0] === 'result' || e[0] === 'abort'); t += 33) {
    const s = traj ? traj.sample((t - tLeg) / 1000) : { dx: 0, r: 1, m: 0 };
    const r = s.r * R0;
    eng.update(t, r > 1.7 * R0 || Math.abs(s.m) > OUT_M ? null : { dx: s.dx * R0, r });
    const last = ev.at(-1);
    if (last?.[0] === 'target' && last[1].leg !== traj?.leg) {
      tLeg = t;
      traj = { ...spiderLegTrajectory({ target: last[1].target, camM: 4 }), leg: last[1].leg };
    }
  }
  const res = ev.find((e) => e[0] === 'result');
  assert.ok(res, JSON.stringify(ev.filter((e) => e[0] === 'abort')));
  assert.equal(res[1].valid, true);
  assert.equal(res[1].legs.length, 5);
});

test('Spider: Abbruch "Nicht zurück in die Mitte" liefert Diagnose', () => {
  const ev = [];
  const eng = new SpiderEngine({ params: { random: false }, rand: lcg(1), onEvent: (n, d) => ev.push([n, d]) });
  eng.start();
  let t = 0;
  for (; eng.state !== 'out'; t += 33) eng.update(t, { dx: 0, r: 1 });
  for (; eng.state === 'out'; t += 33) eng.update(t, { dx: -2.5, r: 1 }); // links erreicht
  // bleibt zu weit vorne stehen
  for (let k = 0; k < 300 && eng.state === 'back'; k++, t += 33) eng.update(t, { dx: 0, r: 1.4 });
  const ab = ev.find((e) => e[0] === 'abort');
  assert.equal(ab[1].reason, 'Nicht zurück in die Mitte');
  assert.deepEqual(ab[1].detail.closest.miss, ['vorne']);
  assert.equal(ab[1].detail.closest.rel, 1.4);
});

// ----- Bücken als Indiz -----
const BENT = { hand: 0.8, head: -0.2 };
const UP = { hand: -1.0, head: 0.5 };

/** Engine bis zum ersten Pfeil bringen (klassisch: erstes Ziel links; order überschreibbar). */
function toFirstTarget(order) {
  const ev = [];
  const eng = new SpiderEngine({ params: { random: false }, rand: lcg(1), onEvent: (n, d) => ev.push([n, d]) });
  if (order) eng.makeOrder = () => [...order];
  eng.start();
  let t = 0;
  for (; eng.state !== 'out'; t += 33) eng.update(t, { dx: 0, r: 1, b: UP });
  return { eng, ev, t };
}

test('Spider/Bücken: Hütchen links nah, nicht weit genug für sideDx, Bücken zählt als erreicht', () => {
  const { eng, ev, t: t0 } = toFirstTarget();
  let t = t0;
  for (let k = 0; k < 15; k++, t += 33) eng.update(t, { dx: -1.2, r: 1, b: UP }); // nur 1,2 statt 2,0
  assert.equal(eng.state, 'out');
  for (let k = 0; k < 4; k++, t += 33) eng.update(t, { dx: -1.2, r: 0.9, b: BENT });
  assert.equal(eng.state, 'back');
  assert.equal(ev.find((e) => e[0] === 'reached')[1].via, 'bend');
});

test('Spider/Bücken: vorne, r erreicht frontR nicht, Bücken zählt; verkürzter Rumpf zählt nicht als Mitte', () => {
  const { eng, ev, t: t0 } = toFirstTarget(['front', 'left', 'front-left', 'front-right', 'right']);
  let t = t0;
  for (let k = 0; k < 15; k++, t += 33) eng.update(t, { dx: 0, r: 1 + k * 0.018, b: UP }); // bis r = 1,25 (< frontR)
  assert.equal(eng.state, 'out');
  // gebückt: Rumpf im Bild kürzer, r fällt in die Mittelzone
  for (let k = 0; k < 15; k++, t += 33) eng.update(t, { dx: 0, r: 1.0, b: BENT });
  assert.equal(ev.find((e) => e[0] === 'reached')[1].via, 'bend');
  assert.equal(eng.state, 'back', 'Mitte darf beim Bücken am Hütchen nicht zählen');
  assert.ok(!ev.some((e) => e[0] === 'leg'));
  // aufrichten (noch vorne), dann zurück in die Mitte
  for (let k = 0; k < 5; k++, t += 33) eng.update(t, { dx: 0, r: 1.25, b: UP });
  assert.equal(eng.state, 'back');
  for (let k = 0; k < 5; k++, t += 33) eng.update(t, { dx: 0, r: 1.05, b: UP });
  assert.equal(ev.filter((e) => e[0] === 'leg').length, 1);
});

test('Spider/Bücken: in der Mitte oder in die falsche Richtung zählt nicht', () => {
  const { eng, ev, t: t0 } = toFirstTarget();
  let t = t0 + 400;
  for (let k = 0; k < 10; k++, t += 33) eng.update(t, { dx: 0, r: 1, b: BENT });
  assert.equal(eng.state, 'out', 'Bücken am Start ist kein Hütchen');
  for (let k = 0; k < 10; k++, t += 33) eng.update(t, { dx: 1.0, r: 1, b: BENT }); // rechts statt links
  assert.equal(eng.state, 'out');
  assert.ok(!ev.some((e) => e[0] === 'reached'));
});

test('Spider/Bücken: Hände auf den Knien in der Mitte blockieren höchstens bendBlockMs', () => {
  const { eng, ev, t: t0 } = toFirstTarget();
  let t = t0;
  for (let k = 0; k < 10; k++, t += 33) eng.update(t, { dx: -2.5, r: 1, b: UP });
  assert.equal(eng.state, 'back');
  const tBack = t;
  for (; eng.state === 'back' && t < tBack + 5000; t += 33) eng.update(t, { dx: 0, r: 0.95, b: BENT });
  const leg = ev.find((e) => e[0] === 'leg');
  assert.ok(leg, 'Mitte wird nach der Blockzeit trotzdem gezählt');
  assert.ok(t - tBack >= eng.p.bendBlockMs && t - tBack < eng.p.bendBlockMs + 200);
});

test('Spider/Bücken: ohne Merkmale (b fehlt) verhält sich alles wie bisher', () => {
  const { eng, t: t0 } = toFirstTarget();
  let t = t0;
  for (let k = 0; k < 15; k++, t += 33) eng.update(t, { dx: -1.2, r: 1 });
  assert.equal(eng.state, 'out');
});
