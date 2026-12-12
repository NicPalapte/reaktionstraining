import test from 'node:test';
import assert from 'node:assert/strict';
import { DebugRecorder, videoExt } from '../js/debug-recorder.js';
import { SpiderEngine } from '../js/spider-engine.js';

test('DebugRecorder: Protokoll pro Bild, Startposition als ref-Ereignis, ohne Video', async () => {
  const dbg = new DebugRecorder({ kind: 'spider', cal: { x0: 0.5, s0: 60 } });
  dbg.t0 = 0;
  const eng = new SpiderEngine({ rand: () => 0, onEvent: (n, d) => dbg.event(eng.t, n, d) });
  eng.start();
  let t = 0;
  for (; eng.state !== 'out'; t += 33) {
    dbg.frame(t, { x: 0.5, y: 0.5, s: 60 }, { dx: 0, r: 1.1 }, eng);
    eng.update(t, { dx: 0, r: 1.1 });
  }
  dbg.frame(t, null, null, eng);
  const rec = await dbg.finish();
  assert.equal(rec.id, 'last');
  assert.equal(rec.video, null);
  const { log } = rec;
  assert.deepEqual(log.frame_cols, ['t', 'x', 'y', 's', 'dx', 'r', 'state', 'zone', 'hand', 'head', 'bend']);
  assert.equal(log.frames.at(-1)[1], null, 'nicht erkannt -> null');
  assert.equal(log.params.centerHi, eng.p.centerHi);
  const ref = log.events.find((e) => e[1] === 'ref');
  assert.deepEqual(ref[2], { dx: 0, r: 1.1 });
  assert.ok(log.events.some((e) => e[1] === 'target'));
  assert.equal(videoExt('video/mp4;codecs=avc1'), 'mp4');
  assert.equal(videoExt('video/webm'), 'webm');
});
