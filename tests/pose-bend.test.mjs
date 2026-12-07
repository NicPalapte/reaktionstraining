import test from 'node:test';
import assert from 'node:assert/strict';
import { bendFeatures } from '../js/pose.js';

const lm = (pts) => {
  const a = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  for (const [i, y] of Object.entries(pts)) a[i] = { x: 0.5, y, visibility: 0.9 };
  return a;
};
const VH = 1000;

test('bendFeatures: aufrecht vs. Boden berühren', () => {
  // aufrecht: Nase 0.3, Schultern 0.4, Hüfte 0.6 (s = 200 px), Hände 0.6, Knie 0.75
  const up = bendFeatures(lm({ 0: 0.3, 15: 0.6, 16: 0.58, 25: 0.75, 26: 0.75 }), 0.4, 200, VH);
  assert.equal(up.head, 0.5);
  assert.equal(up.hand, -0.75);
  // gebückt: Schultern 0.62 (Rumpf verkürzt, s = 80 px), Nase 0.66, Hand am Boden 0.95, Knie 0.8
  const down = bendFeatures(lm({ 0: 0.66, 15: 0.95, 25: 0.8, 26: 0.8 }), 0.62, 80, VH);
  assert.ok(down.head < 0.1, `head ${down.head}`);
  assert.ok(down.hand >= 0.3, `hand ${down.hand}`);
});

test('bendFeatures: unsichtbare oder außerhalb des Bildes liegende Punkte -> null', () => {
  const a = lm({ 0: 0.3 });
  a[15] = { x: 0.5, y: 1.2, visibility: 0.9 }; // unter dem Bildrand
  a[25] = { x: 0.5, y: 0.8, visibility: 0.1 };
  const f = bendFeatures(a, 0.4, 200, VH);
  assert.equal(f.hand, null);
  assert.equal(f.head, 0.5);
});
