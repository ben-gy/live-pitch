// Off-ball movement: where every player should be at time T, and how they get there.

import { S, PW, PH, settings, clamp, lerp, lerpP, dist, ease, lastAt } from './state.js';
import { teamToAbs, absToTeam, activeIds, otherTeam } from './data.js';

// ---------------------------------------------------------------- usual positions
let baseCache = { T: -1e15, sig: '', map: new Map() };

// Each player's usual spot: their real average touch position over the last 20
// minutes, blended with the formation slot when they've had few touches.
export function basePositions(T) {
  if (Math.abs(T - baseCache.T) < 1500 && baseCache.sig === S.sig) return baseCache.map;
  const map = new Map();
  const baseOf = (id, depth = 0) => {
    if (map.has(id)) return map.get(id);
    const info = S.info.get(id);
    const evs = S.pev.get(id) || [];
    let sx = 0, sy = 0, w = 0;
    for (let k = lastAt(evs, T); k >= 0; k--) {
      const e = evs[k];
      if (e.t < T - 20 * 60000) break;
      sx += e.x; sy += e.y; w += 1;
    }
    let slot = info?.slot;
    if (info?.replaces && depth < 4) slot = baseOf(info.replaces, depth + 1);
    slot = slot || { x: 50, y: 50 };
    const k = info?.gk ? 0 : w / (w + 4);
    const b = { x: lerp(slot.x, w ? sx / w : slot.x, k), y: lerp(slot.y, w ? sy / w : slot.y, k) };
    map.set(id, b);
    return b;
  };
  for (const id of S.info.keys()) baseOf(id);
  baseCache = { T, sig: S.sig, map };
  return map;
}

const LOOKAHEAD = 7000;

function nearestEvents(evs, T) {
  const i = lastAt(evs, T);
  return { prev: i >= 0 ? evs[i] : null, next: evs[i + 1] || null };
}

// ---------------------------------------------------------------- set pieces
const ATT_CORNER = [[88, 45], [90, 55], [86, 51], [93, 50], [84, 40], [84, 61], [76, 36], [76, 64], [55, 32], [55, 68], [50, 50]];
const ATT_FK = [[84, 42], [84, 50], [84, 58], [87, 46], [87, 54], [78, 36], [78, 64], [60, 30], [55, 68], [50, 50], [45, 40]];
const DEF_CORNER = [[3, 44], [3, 56], [7, 42], [7, 50], [7, 58], [10, 46], [10, 54], [13, 40], [13, 60], [17, 50], [36, 50]];
const PEN_ARC = [[81, 30], [81, 70], [80, 38], [80, 62], [79, 46], [79, 54], [77, 34], [77, 66], [74, 42], [74, 58], [60, 50]];

export function setPieceAt(T) {
  for (const sp of S.setPieces) if (T >= sp.start && T <= sp.end) return sp;
  return null;
}

function setPieceSpots(sp, team, ids, bases, T) {
  const spots = new Map();
  const out = ids.filter((id) => !S.info.get(id)?.gk);
  const gk = ids.find((id) => S.info.get(id)?.gk);
  const attacking = team.id === sp.team;
  const byBase = (asc) => (a, b) => ((bases.get(a)?.x ?? 50) - (bases.get(b)?.x ?? 50)) * (asc ? 1 : -1);

  if (sp.kind === 'kickoff') {
    for (const id of out) {
      const b = bases.get(id) || { x: 40, y: 50 };
      spots.set(id, { x: Math.min(46, 12 + b.x * 0.42), y: 50 + (b.y - 50) * 0.9 });
    }
    if (attacking && sp.taker && out.includes(sp.taker)) spots.set(sp.taker, { x: 49.5, y: 50 });
    return spots;
  }
  if (sp.kind === 'penalty') {
    // Everyone outside the box; the taker on the spot; the keeper on the line.
    const rest = out.filter((id) => id !== sp.taker).sort(byBase(!attacking));
    rest.forEach((id, i) => {
      const s = PEN_ARC[(attacking ? i * 2 : i * 2 + 1) % PEN_ARC.length];
      spots.set(id, attacking ? { x: s[0], y: s[1] } : { x: 100 - s[0], y: 100 - s[1] });
    });
    if (attacking && sp.taker && T <= sp.kick) spots.set(sp.taker, { x: 87.5, y: 50 });
    if (!attacking && gk) spots.set(gk, { x: 0.6, y: 50 });
    return spots;
  }
  if (attacking) {
    if (sp.taker && out.includes(sp.taker) && T <= sp.kick) {
      spots.set(sp.taker, { x: sp.kind === 'corner' ? 99.5 : sp.x - 0.8, y: sp.kind === 'corner' ? (sp.y < 50 ? 0.5 : 99.5) : sp.y });
    }
    const rest = out.filter((id) => id !== sp.taker).sort(byBase(false));
    const layout = sp.kind === 'corner' ? ATT_CORNER : ATT_FK;
    rest.forEach((id, i) => { const s = layout[i] || [50, 50]; spots.set(id, { x: s[0], y: s[1] }); });
    return spots;
  }
  const rest = out.sort(byBase(true));
  if (sp.kind === 'corner') {
    rest.forEach((id, i) => { const s = DEF_CORNER[i] || [20, 50]; spots.set(id, { x: s[0], y: s[1] }); });
    return spots;
  }
  // Free kick: a wall of four 9.15 m from the ball toward goal; others along the six-yard line.
  const bx = (100 - sp.x) * 1.05, by = (100 - sp.y) * 0.68;
  const len = Math.hypot(0 - bx, 34 - by) || 1;
  const ux = (0 - bx) / len, uy = (34 - by) / len;
  const cx = bx + ux * 9.15, cy = by + uy * 9.15;
  rest.slice(-4).forEach((id, i) => {
    const o = (i - 1.5) * 0.75;
    spots.set(id, { x: (cx - uy * o) / 1.05, y: (cy + ux * o) / 0.68 });
  });
  rest.slice(0, -4).forEach((id, i) => { const s = DEF_CORNER[i + 2] || [14, 50]; spots.set(id, { x: s[0] + 3, y: s[1] }); });
  return spots;
}

// ---------------------------------------------------------------- celebrations
export function celebrationAt(T) {
  if (!settings.celebrations) return null;
  for (const g of S.goals) if (T >= g.t + 500 && T <= g.t + 9500) return g;
  return null;
}

function celebrationTargets(g, T, period, targets) {
  const scoringIds = activeIds(g.team, T);
  const concedingIds = activeIds(otherTeam(g.team), T);
  let hero = !g.og && scoringIds.includes(g.scorer) ? g.scorer : null;
  if (!hero) {
    // Own goal: the scoring side gathers round whoever was nearest the ball.
    const goalPos = teamToAbs(g.team, period, 100, 50);
    hero = scoringIds.filter((id) => !S.info.get(id)?.gk)
      .sort((a, b) => dist(S.disp.get(a) || goalPos, goalPos) - dist(S.disp.get(b) || goalPos, goalPos))[0];
  }
  const heroPos = S.disp.get(hero) || teamToAbs(g.team, period, 90, 50);
  const heroTeam = absToTeam(g.team, period, heroPos.x, heroPos.y);
  const flag = teamToAbs(g.team, period, 97, heroTeam.y > 50 ? 95 : 5);
  const u = clamp((T - g.t - 500) / 4000, 0, 1);
  const heroTarget = lerpP(heroPos, flag, ease(u) * 0.35 + 0.05);
  targets.set(hero, { ...heroTarget, speed: 7.5 });
  let k = 0;
  for (const id of scoringIds) {
    if (id === hero) continue;
    const info = S.info.get(id);
    if (info?.gk) { targets.set(id, { ...teamToAbs(g.team, period, 22, 50), speed: 4 }); continue; }
    const ang = (k++ / 9) * Math.PI * 2;
    const r = 1.6 + (k % 3) * 0.7;
    targets.set(id, { x: heroPos.x + Math.cos(ang) * r, y: heroPos.y + Math.sin(ang) * r, speed: 7 });
  }
  // The other side trudges back toward the halfway line.
  for (const id of concedingIds) {
    const cur = S.disp.get(id);
    if (!cur) continue;
    const tf = absToTeam(otherTeam(g.team), period, cur.x, cur.y);
    const info = S.info.get(id);
    const back = info?.gk ? { x: 4, y: 50 } : { x: clamp(tf.x, 20, 44), y: lerp(tf.y, 50, 0.2) };
    targets.set(id, { ...teamToAbs(otherTeam(g.team), period, back.x, back.y), speed: 2.2 });
  }
}

// ---------------------------------------------------------------- targets
export function targetsAt(T, ball, st) {
  const bases = basePositions(T);
  const targets = new Map();
  const sp = setPieceAt(T);
  const celebration = celebrationAt(T);
  for (const team of [S.home, S.away]) {
    const inPoss = st.poss === team.id;
    const bt = absToTeam(team.id, st.period, ball.x, ball.y);
    const s = clamp((bt.x - 10) / 80, 0, 1);
    const ids = activeIds(team.id, T);
    const pressers = [];
    const spots = sp ? setPieceSpots(sp, team, ids, bases, T) : null;
    for (const id of ids) {
      const info = S.info.get(id);
      const b = bases.get(id) || { x: 50, y: 50 };
      let x, y;
      if (spots?.has(id)) {
        ({ x, y } = spots.get(id));
      } else if (info?.gk) {
        x = 3 + s * 11;
        y = 50 + (bt.y - 50) * 0.15;
      } else {
        const low = 9 + (b.x - 5) * (inPoss ? 0.62 : 0.55);
        const high = 37 + (b.x - 5) * 0.64;
        x = lerp(low, high, s) + (inPoss ? 3 : -3);
        y = 50 + (b.y - 50) * (inPoss ? 1.0 : 0.7) + (bt.y - 50) * (inPoss ? 0.2 : 0.35);
        x = clamp(x, 4, 95);
        y = clamp(y, 3, 97);
        if (!inPoss) pressers.push(id);
      }
      let tg = teamToAbs(team.id, st.period, x, y);

      // Pull the player toward the ball events they're really involved in.
      const evs = S.pev.get(id);
      if (evs) {
        const { prev, next } = nearestEvents(evs, T);
        if (prev && prev.period === st.period && T - prev.t < 3500) tg = lerpP(tg, prev.abs, (1 - (T - prev.t) / 3500) ** 2);
        // Start drifting toward the next touch early so the run is smooth, and
        // get there for the moment it happens.
        if (next && next.period === st.period && next.t - T < LOOKAHEAD) {
          const u = 1 - (next.t - T) / LOOKAHEAD;
          tg = lerpP(tg, next.abs, u < 0.6 ? ease(u / 0.6) * 0.85 : 0.85 + 0.15 * ((u - 0.6) / 0.4));
          const need = dist(S.disp.get(id) || tg, next.abs) / Math.max(0.3, (next.t - T) / 1000);
          if (need > 6) tg.speed = clamp(need * 1.1, 8, 10.5);
        }
      }
      targets.set(id, tg);
    }
    // The side without the ball presses with its nearest one or two players.
    if (!inPoss && !ball.flight && !sp && !celebration && !ball.dead) {
      const ranked = pressers
        .map((id) => ({ id, d: dist(S.disp.get(id) || targets.get(id), ball) }))
        .sort((a, b) => a.d - b.d);
      const ownGoal = teamToAbs(team.id, st.period, 0, 50);
      const len = dist(ownGoal, ball) || 1;
      const spot = { x: ball.x + ((ownGoal.x - ball.x) / len) * 1.8, y: ball.y + ((ownGoal.y - ball.y) / len) * 1.8 };
      if (ranked[0] && ranked[0].d < 25) targets.set(ranked[0].id, lerpP(targets.get(ranked[0].id), spot, 0.8));
      if (ranked[1] && ranked[1].d < 20) targets.set(ranked[1].id, lerpP(targets.get(ranked[1].id), spot, 0.3));
    }
  }
  if (celebration) celebrationTargets(celebration, T, st.period, targets);
  return targets;
}

// Move each player toward their target at a realistic running speed.
export function stepPlayers(targets, dtSim, snap, T) {
  for (const [id, tg] of targets) {
    let d = S.disp.get(id);
    if (!d) {
      // A substitute who has just come on runs in from the touchline.
      const sub = S.subs.find((s) => s.on === id && T - s.t < 40000 && T >= s.t);
      d = !snap && sub ? { x: PW / 2 + 2, y: PH + 1.5 } : { x: tg.x, y: tg.y };
      S.disp.set(id, d);
      if (snap || !sub) continue;
    }
    if (snap) { d.x = tg.x; d.y = tg.y; d.vx = 0; d.vy = 0; continue; }
    if (dtSim <= 0) continue;
    // Steer toward the target: the wanted velocity grows with distance, capped at
    // running speed, and real acceleration limits how fast it can change.
    const dx = tg.x - d.x, dy = tg.y - d.y;
    const gap = Math.hypot(dx, dy);
    const vmax = tg.speed || 8;
    let wx = dx * 1.9, wy = dy * 1.9;
    const w = Math.hypot(wx, wy);
    if (w > vmax) { wx *= vmax / w; wy *= vmax / w; }
    const accel = (vmax >= 9 ? 11 : 7) * dtSim;
    let ax = wx - (d.vx || 0), ay = wy - (d.vy || 0);
    const a = Math.hypot(ax, ay);
    if (a > accel) { ax *= accel / a; ay *= accel / a; }
    d.vx = (d.vx || 0) + ax;
    d.vy = (d.vy || 0) + ay;
    // Don't overshoot a target that's nearly reached.
    let sx = d.vx * dtSim, sy = d.vy * dtSim;
    const s = Math.hypot(sx, sy);
    if (s > gap) { sx *= gap / s; sy *= gap / s; d.vx *= 0.5; d.vy *= 0.5; }
    d.x += sx;
    d.y += sy;
    d.speed = Math.hypot(d.vx, d.vy);
    if (d.speed > 0.6) d.dir = Math.atan2(d.vy, d.vx);
  }
  for (const id of [...S.disp.keys()]) if (!targets.has(id)) S.disp.delete(id);
}
