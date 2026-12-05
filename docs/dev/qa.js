// Rewatch harness: runs a whole match through the engine frame by frame (no
// drawing) and reports where the motion is unrealistic or out of sync.
//   const qa = await import('/dev/qa.js'); await qa.run('401879213')

import { S, dist, lastAt } from '../js/state.js';
import { processRecord, stateAt, ballAt, SHOT } from '../js/data.js';
import { targetsAt, stepPlayers } from '../js/engine.js';
import * as source from '../js/source.js';

const pct = (arr, p) => (arr.length ? arr.slice().sort((a, b) => a - b)[Math.floor((arr.length - 1) * p)] : 0);

export async function run(event, { fps = 30, from = 0, minutes = 200 } = {}) {
  const rec = await source.record(event);
  processRecord(rec);
  S.sig = `qa:${event}`;
  S.disp.clear();
  const dt = 1 / fps;
  const start = S.firstT + from * 60000;
  const end = Math.min(S.latestT, start + minutes * 60000);
  let T = start, prevBall = null, snap = true;
  const ballJumps = [], ballFast = [], playerFast = [], playerJumps = [];
  const prevPos = new Map();
  let frames = 0;
  // Event sync: for each on-ball event, distance from the named player to the ball at that moment.
  const events = S.plays.filter((p) => p.x !== null && p.pl[0]?.id && S.info.has(p.pl[0].id) && !['out', 'corner-awarded', 'offside', 'assist', 'assists-shot', 'foul'].includes(p.ty));
  let ei = 0;
  const sync = [];
  const syncBad = [];
  while (T <= end) {
    // Skip dead spells like the playback does.
    const i = lastAt(S.kf, T);
    const A = S.kf[i], B = S.kf[i + 1];
    if (A && B && B.t - A.t > 90000 && T > A.t + 8000 && T < B.t - 3000) { T = B.t - 3000; snap = true; }
    const st = stateAt(T);
    const ball = ballAt(T);
    const targets = targetsAt(T, ball, st);
    stepPlayers(targets, snap ? 0 : dt, snap, T);
    if (!snap) {
      if (prevBall) {
        const d = dist(prevBall, ball);
        const speed = d / dt;
        const shot = ball.A && SHOT.test(ball.A.play?.ty || '');
        if (d > 4 && !ball.dead) ballJumps.push({ T, d: +d.toFixed(1), kind: ball.A?.kind, ty: ball.A?.play?.ty });
        if (speed > (shot ? 45 : 32)) ballFast.push(speed);
      }
      for (const [id, p] of S.disp) {
        const q = prevPos.get(id);
        if (!q) continue;
        const d = dist(p, q);
        if (d / dt > 10.5) playerFast.push(d / dt);
        if (d > 2.5) playerJumps.push({ T, id, d: +d.toFixed(1) });
      }
    }
    while (ei < events.length && (events[ei]._t || events[ei].t) <= T) {
      const e = events[ei++];
      const pos = S.disp.get(e.pl[0].id);
      const b = ballAt(e._t || e.t);
      if (pos && e.p === st.period) {
        const d = dist(pos, b);
        sync.push(d);
        if (d > 6) syncBad.push({ t: e.ct, ty: e.ty, who: S.info.get(e.pl[0].id)?.short, d: +d.toFixed(1) });
      }
    }
    prevBall = { x: ball.x, y: ball.y };
    prevPos.clear();
    for (const [id, p] of S.disp) prevPos.set(id, { x: p.x, y: p.y });
    snap = false;
    T += dt * 1000;
    frames++;
  }
  return {
    match: `${S.home.short} v ${S.away.short}`,
    frames,
    ball: { jumps: ballJumps.length, fastFrames: ballFast.length, jumpSamples: ballJumps.slice(0, 6) },
    players: { fastFrames: playerFast.length, fastShare: +(playerFast.length / (frames * 22)).toFixed(4), jumps: playerJumps.length, p99speed: +pct(playerFast, 0.99).toFixed(1) },
    sync: { events: sync.length, median: +pct(sync, 0.5).toFixed(2), p90: +pct(sync, 0.9).toFixed(2), over6m: syncBad.length, samples: syncBad.slice(0, 8) },
  };
}
