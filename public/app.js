'use strict';

// ---------------------------------------------------------------------------
// Live Pitch: a 2D match view driven by the Opta-style event feed ESPN exposes.
//
// Coordinates: the feed gives every on-ball event an x/y in "team frame" (0-100,
// x runs from the acting team's own goal to the goal it attacks, y runs from that
// team's right touchline to its left). We convert everything to an absolute frame
// in metres (105 x 68) where the home side attacks left-to-right in the first half.
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const PW = 105, PH = 68;
const qs = new URLSearchParams(location.search);

const S = {
  event: qs.get('event'),
  match: null,
  home: null,
  away: null,
  plays: [],          // all plays sorted by time
  kf: [],             // ball keyframes
  poss: [],           // possession timeline
  pev: new Map(),     // playerId -> on-ball events
  subs: [],
  reds: [],
  info: new Map(),    // playerId -> player info
  disp: new Map(),    // playerId -> displayed position (m)
  T: 0,
  mode: 'live',
  playing: true,
  speed: 1,
  firstT: 0,
  latestT: 0,
  playsSig: '',
  baseCache: { T: -1e15, sig: '', map: new Map() },
  feedCount: -1,
  lastGoalShown: null,
  error: null,
};

const PASSLIKE = new Set(['pass', 'cross', 'free-kick', 'throw-in', 'goal-kick', 'corner-kick', 'kickoff']);
const SHOT = /^(shot|goal(?!-kick)|penalty)/;
const GOAL = /^(goal(?!-kick)|penalty---scored|own-goal)/;
const FLIP_POSS = new Set(['foul', 'out', 'dispossessed', 'offside', 'attempted-tackle']);
const NO_POSS = new Set(['yellow-card', 'red-card', 'second-yellow-card', 'start-delay', 'end-delay', 'assists-shot',
  'assist', 'substitution', 'halftime', 'end-regular-time', 'drop-of-ball', 'corner-awarded', 'blocked-pass']);
const NO_ACTOR = new Set(['corner-awarded', 'offside', 'assists-shot', 'assist']);
const NOTABLE = {
  'shot-on-target': 'shot saved', 'shot-off-target': 'shot wide', 'shot-blocked': 'shot blocked', 'save': 'save',
  'foul': 'foul', 'corner-awarded': 'corner', 'offside': 'offside', 'yellow-card': 'yellow card', 'red-card': 'red card',
  'free-kick': 'free kick', 'tackle': 'tackle', 'interception': 'interception', 'punch': 'punch', 'substitution': 'substitution',
  'take-on': 'takes on his man', 'cross': 'cross', 'goal-kick': 'goal kick', 'throw-in': 'throw-in',
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpP = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ease = (t) => t * t * (3 - 2 * t);

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

// Last index in a time-sorted array with item.t <= T (or -1).
function lastAt(arr, T) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= T) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// ---------------------------------------------------------------- frames
function teamToAbs(team, period, x, y) {
  let ax = x, ay = 100 - y;
  if (team === S.away.id) { ax = 100 - x; ay = y; }
  if (period % 2 === 0) { ax = 100 - ax; ay = 100 - ay; }
  return { x: ax * PW / 100, y: ay * PH / 100 };
}

function absToTeam(team, period, X, Y) {
  let ax = X / PW * 100, ay = Y / PH * 100;
  if (period % 2 === 0) { ax = 100 - ax; ay = 100 - ay; }
  return team === S.away.id ? { x: 100 - ax, y: ay } : { x: ax, y: 100 - ay };
}

const otherTeam = (id) => (id === S.home.id ? S.away.id : S.home.id);

// ---------------------------------------------------------------- lineups
function rank(pos = '') {
  if (pos === 'G') return 0;
  if (/^(CD|SW|LB|RB|D)/.test(pos)) return 1;
  if (/WB$/.test(pos)) return 1.5;
  if (/^(DM|CDM)/.test(pos)) return 2;
  if (/^(LM|RM|CM|M)/.test(pos)) return 2.2;
  if (/^(AM|LW|RW|CAM)/.test(pos)) return 3;
  if (/^(F|CF|ST|FW)/.test(pos)) return 4;
  return 2.5;
}
function side(pos = '') {
  if (/^L/.test(pos)) return 2;
  if (/-L$/.test(pos)) return 1;
  if (/^R/.test(pos)) return -2;
  if (/-R$/.test(pos)) return -1;
  return 0;
}

// Fallback shape from the published formation, used until a player has touched the ball enough.
function computeSlots(team) {
  const starters = team.players.filter((p) => p.starter);
  const gk = starters.find((p) => p.pos === 'G') || starters.find((p) => p.place === 1);
  const out = starters.filter((p) => p !== gk).sort((a, b) => rank(a.pos) - rank(b.pos) || a.place - b.place);
  let lines = (team.formation || '4-4-2').split('-').map(Number).filter((n) => n > 0);
  if (lines.reduce((a, b) => a + b, 0) !== out.length) lines = [4, 4, 2];
  const slots = new Map();
  if (gk) slots.set(gk.id, { x: 5, y: 50 });
  let k = 0;
  lines.forEach((count, li) => {
    const depth = 24 + li * (52 / Math.max(1, lines.length - 1));
    const group = out.slice(k, k + count).sort((a, b) => side(b.pos) - side(a.pos) || a.place - b.place);
    k += count;
    const spread = count === 1 ? 0 : Math.min(21, 76 / count);
    group.forEach((p, j) => slots.set(p.id, { x: depth, y: 50 + ((count - 1) / 2 - j) * spread }));
  });
  return slots;
}

function luminance(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function colourDistance(a, b) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  return Math.hypot(((pa >> 16) & 255) - ((pb >> 16) & 255), ((pa >> 8) & 255) - ((pb >> 8) & 255), (pa & 255) - (pb & 255));
}

function setupTeams() {
  const [h, a] = ['home', 'away'].map((ha) => S.match.teams.find((t) => t.homeAway === ha));
  const firstTime = !S.home;
  S.home = h; S.away = a;
  h.kit = '#' + (h.color || '1d4fd8');
  a.kit = '#' + (a.color || 'd11317');
  if (colourDistance(h.kit, a.kit) < 90) a.kit = '#' + (a.alt || 'ffffff');
  if (colourDistance(a.kit, '#ffffff') < 40 && colourDistance(h.kit, '#ffffff') < 40) a.kit = '#222222';
  const gkPalette = ['#f2c94c', '#2dd4bf', '#a78bfa', '#111827', '#f97316'];
  const pickGk = (avoid) => gkPalette.find((c) => avoid.every((k) => colourDistance(c, k) > 120)) || '#f2c94c';
  h.gkKit = pickGk([h.kit, a.kit]);
  a.gkKit = pickGk([h.kit, a.kit, h.gkKit]);
  for (const team of [h, a]) {
    const slots = computeSlots(team);
    for (const p of team.players) {
      const prev = S.info.get(p.id);
      S.info.set(p.id, {
        ...p, team: team.id, gk: p.pos === 'G',
        slot: slots.get(p.id) || prev?.slot || null,
        replaces: prev?.replaces || null,
      });
    }
  }
  if (firstTime) {
    $('homeName').textContent = h.short || h.name;
    $('awayName').textContent = a.short || a.name;
    $('homeKit').style.background = h.kit;
    $('awayKit').style.background = a.kit;
    document.title = `${h.short} v ${a.short} · Live Pitch`;
  }
}

// ---------------------------------------------------------------- data processing
function processPlays(raw) {
  const plays = raw.filter((p) => p.t).sort((a, b) => a.t - b.t || a.i - b.i);
  S.plays = plays;
  S.firstT = plays[0]?.t || 0;
  S.latestT = plays.length ? plays[plays.length - 1].t : 0;

  // Ball keyframes.
  const pos = plays.filter((p) => p.x !== null && p.y !== null && p.tm && p.p);
  const kf = [];
  let lastT = -Infinity;
  for (let k = 0; k < pos.length; k++) {
    const p = pos[k];
    const a = teamToAbs(p.tm, p.p, p.x, p.y);
    const t = Math.max(p.t, lastT + 150);
    p._t = t;
    const node = { t, x: a.x, y: a.y, play: p, kind: 'touch', h: 0 };
    kf.push(node);
    lastT = t;
    if (p.x2 !== null && p.y2 !== null && (PASSLIKE.has(p.ty) || SHOT.test(p.ty))) {
      const b = teamToAbs(p.tm, p.p, p.x2, p.y2);
      const d = dist(a, b);
      const shot = SHOT.test(p.ty);
      const v = shot ? 26 : d > 30 ? 20 : 14;
      let te = t + Math.max(250, (d / v) * 1000);
      const next = pos[k + 1];
      if (next) te = Math.min(te, Math.max(next.t, t + 400) - 100);
      if (te > t + 120) {
        node.kind = shot ? 'shot' : 'pass';
        node.h = !shot && (d > 28 || p.ty === 'cross') ? Math.min(9, d / 5) : 0;
        kf.push({ t: te, x: b.x, y: b.y, play: p, kind: 'end', h: 0 });
        lastT = te;
      }
    }
  }
  S.kf = kf;

  // Possession timeline.
  S.poss = plays
    .filter((p) => p.tm && !NO_POSS.has(p.ty))
    .map((p) => ({ t: p._t || p.t, team: FLIP_POSS.has(p.ty) ? otherTeam(p.tm) : p.tm }));

  // Each player's on-ball events, in their own team frame.
  const pev = new Map();
  for (const p of pos) {
    if (NO_ACTOR.has(p.ty)) continue;
    const actor = p.pl[0];
    if (!actor?.id || !S.info.has(actor.id)) continue;
    const team = S.info.get(actor.id).team;
    let x = p.x, y = p.y;
    if (team !== p.tm) { x = 100 - x; y = 100 - y; }
    const e = { t: p._t, x, y, period: p.p, abs: teamToAbs(team, p.p, x, y) };
    if (!pev.has(actor.id)) pev.set(actor.id, []);
    pev.get(actor.id).push(e);
  }
  S.pev = pev;

  // Corners and attacking free kicks: from the stoppage to just after the delivery.
  const STOPS = new Set(['corner-awarded', 'out', 'foul', 'save', 'shot-blocked', 'clear', 'offside', 'punch']);
  S.setPieces = [];
  for (let k = 0; k < plays.length; k++) {
    const p = plays[k];
    if (p.x === null || !p.tm) continue;
    const kick = p._t || p.t;
    const prev = plays[k - 1];
    const centre = Math.abs(p.x - 50) < 2 && Math.abs(p.y - 50) < 2 && (PASSLIKE.has(p.ty));
    if (centre && (!prev || prev.p !== p.p || GOAL.test(prev.ty) || prev.ty === 'assist' || kick - (prev._t || prev.t) > 30000)) {
      S.setPieces.push({ start: kick - 30000, kick, end: kick + 1000, team: p.tm, taker: p.pl[0]?.id, kickoff: true, x: 50, y: 50 });
      continue;
    }
    const corner = PASSLIKE.has(p.ty) && p.ty !== 'throw-in' && p.x >= 98.5 && (p.y <= 2 || p.y >= 98);
    const fk = (p.ty === 'free-kick' && p.x >= 66) || (SHOT.test(p.ty) && /free kick/i.test(p.txt));
    if (!corner && !fk) continue;
    let start = kick - 25000;
    for (let j = k - 1; j >= 0 && p.t - plays[j].t < 60000; j--) {
      if (STOPS.has(plays[j].ty)) { start = Math.max((plays[j]._t || plays[j].t) + 1500, kick - 45000); break; }
    }
    S.setPieces.push({ start, kick, end: kick + (corner ? 5000 : 3500), team: p.tm, taker: p.pl[0]?.id, corner, x: p.x, y: p.y });
  }

  // Substitutions and red cards.
  S.subs = [];
  S.reds = [];
  for (const p of plays) {
    if (p.ty === 'substitution') {
      const on = p.pl.find((q) => q.r === 'subbed-in')?.id;
      const off = p.pl.find((q) => q.r === 'subbed-out')?.id;
      if (on && off) {
        S.subs.push({ t: p.t, on, off });
        const info = S.info.get(on);
        if (info) info.replaces = off;
      }
    }
    if (p.red || p.ty === 'red-card' || p.ty === 'second-yellow-card') {
      const id = p.pl[0]?.id;
      if (id) S.reds.push({ t: p.t, id });
    }
  }
}

// ---------------------------------------------------------------- state at time T
function stateAt(T) {
  const i = lastAt(S.plays, T);
  const last = i >= 0 ? S.plays[i] : null;
  let hs = 0, as = 0, period = 1, clock = "0'";
  for (let k = i; k >= 0; k--) {
    const p = S.plays[k];
    if (p.hs !== null && p.as !== null) { hs = p.hs; as = p.as; break; }
  }
  if (last) {
    period = last.p || 1;
    clock = last.ct || clock;
    if (last.ty === 'halftime') clock = 'HT';
    if (last.ty === 'end-regular-time') clock = 'FT';
  }
  const pi = lastAt(S.poss, T);
  return { hs, as, period, clock, poss: pi >= 0 ? S.poss[pi].team : S.home.id, last };
}

function ballAt(T) {
  const kf = S.kf;
  if (!kf.length) return { x: PW / 2, y: PH / 2, h: 0 };
  const i = lastAt(kf, T);
  if (i < 0) return { x: kf[0].x, y: kf[0].y, h: 0, A: kf[0] };
  const A = kf[i], B = kf[i + 1];
  if (!B) return { x: A.x, y: A.y, h: 0, A };
  const gap = B.t - A.t;
  if (A.kind === 'pass' || A.kind === 'shot') {
    const u = clamp((T - A.t) / gap, 0, 1);
    const e = A.kind === 'shot' ? u : 1 - (1 - u) ** 1.5;
    return { ...lerpP(A, B, e), h: A.h ? 4 * A.h * u * (1 - u) : 0, A, B, flight: true };
  }
  // Carry or dead ball: hold, then move at dribbling pace to the next touch.
  // After a long stoppage (goal, injury, half-time) the ball is simply placed for the restart.
  if (gap > 25000) return T < A.t + 6000 ? { x: A.x, y: A.y, h: 0, A, B } : { x: B.x, y: B.y, h: 0, A, B };
  const travel = Math.min(gap, (dist(A, B) / 6.5) * 1000);
  const start = B.t - travel;
  if (T < start) return { x: A.x, y: A.y, h: 0, A, B };
  const u = clamp((T - start) / Math.max(1, travel), 0, 1);
  return { ...lerpP(A, B, u), h: 0, A, B };
}

function activeIds(teamId, T) {
  const team = teamId === S.home.id ? S.home : S.away;
  const ids = new Set(team.players.filter((p) => p.starter).map((p) => p.id));
  for (const s of S.subs) {
    if (s.t > T || !ids.has(s.off)) continue;
    ids.delete(s.off);
    ids.add(s.on);
  }
  for (const r of S.reds) if (r.t <= T) ids.delete(r.id);
  return [...ids];
}

// Each player's usual position: their real average touch position over the last
// 20 minutes, blended with the formation slot when they've had few touches.
function basePositions(T) {
  const sig = S.playsSig;
  if (Math.abs(T - S.baseCache.T) < 1500 && S.baseCache.sig === sig) return S.baseCache.map;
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
  S.baseCache = { T, sig, map };
  return map;
}

function nearestEvents(evs, T) {
  const i = lastAt(evs, T);
  return { prev: i >= 0 ? evs[i] : null, next: evs[i + 1] || null };
}

// Team-frame spots for set pieces. Attackers fill the box in order of how attacking
// their usual position is; defenders do the same in their own box.
const ATT_CORNER = [[88, 45], [90, 55], [86, 51], [93, 50], [84, 40], [84, 61], [76, 36], [76, 64], [55, 32], [55, 68], [50, 50]];
const ATT_FK = [[84, 42], [84, 50], [84, 58], [87, 46], [87, 54], [78, 36], [78, 64], [60, 30], [55, 68], [50, 50], [45, 40]];
const DEF_CORNER = [[3, 44], [3, 56], [7, 42], [7, 50], [7, 58], [10, 46], [10, 54], [13, 40], [13, 60], [17, 50], [36, 50]];

function setPieceAt(T) {
  for (const sp of S.setPieces || []) if (T >= sp.start && T <= sp.end) return sp;
  return null;
}

function setPieceSpots(sp, team, ids, bases, T) {
  const spots = new Map();
  const out = ids.filter((id) => !S.info.get(id)?.gk);
  if (sp.kickoff) {
    // Everyone back in their own half in their usual shape; the taker on the spot.
    for (const id of out) {
      const b = bases.get(id) || { x: 40, y: 50 };
      spots.set(id, { x: Math.min(46, 12 + b.x * 0.42), y: 50 + (b.y - 50) * 0.9 });
    }
    if (team.id === sp.team && sp.taker && out.includes(sp.taker)) spots.set(sp.taker, { x: 49.5, y: 50 });
    return spots;
  }
  if (team.id === sp.team) {
    const takerHere = sp.taker && out.includes(sp.taker) && T <= sp.kick;
    if (takerHere) spots.set(sp.taker, { x: sp.corner ? 99.5 : sp.x - 0.8, y: sp.corner ? (sp.y < 50 ? 0.5 : 99.5) : sp.y });
    const rest = out.filter((id) => id !== sp.taker).sort((a, b) => (bases.get(b)?.x ?? 50) - (bases.get(a)?.x ?? 50));
    const layout = sp.corner ? ATT_CORNER : ATT_FK;
    rest.forEach((id, i) => { const s = layout[i] || [50, 50]; spots.set(id, { x: s[0], y: s[1] }); });
  } else {
    const rest = out.sort((a, b) => (bases.get(a)?.x ?? 50) - (bases.get(b)?.x ?? 50));
    if (sp.corner) {
      rest.forEach((id, i) => { const s = DEF_CORNER[i] || [20, 50]; spots.set(id, { x: s[0], y: s[1] }); });
    } else {
      // Wall of four 9.15 m from the ball toward goal, everyone else on the edge of the six-yard box.
      const bx = (100 - sp.x) * 1.05, by = (100 - sp.y) * 0.68;
      const gx = 0, gy = 34;
      const len = Math.hypot(gx - bx, gy - by) || 1;
      const ux = (gx - bx) / len, uy = (gy - by) / len;
      const cx = bx + ux * 9.15, cy = by + uy * 9.15;
      const wall = rest.slice(-4);
      const others = rest.slice(0, -4);
      wall.forEach((id, i) => {
        const o = (i - 1.5) * 0.75;
        spots.set(id, { x: (cx - uy * o) / 1.05, y: (cy + ux * o) / 0.68 });
      });
      others.forEach((id, i) => { const s = DEF_CORNER[i + 2] || [14, 50]; spots.set(id, { x: s[0] + 3, y: s[1] }); });
    }
  }
  return spots;
}

function targetsAt(T, ball, st) {
  const bases = basePositions(T);
  const targets = new Map();
  const sp = setPieceAt(T);
  for (const team of [S.home, S.away]) {
    const inPoss = st.poss === team.id;
    const bt = absToTeam(team.id, st.period, ball.x, ball.y);
    const s = clamp((bt.x - 10) / 80, 0, 1);
    const ids = activeIds(team.id, T);
    const defenders = [];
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
        const width = inPoss ? 1.0 : 0.7;
        const slide = inPoss ? 0.2 : 0.35;
        y = 50 + (b.y - 50) * width + (bt.y - 50) * slide;
        x = clamp(x, 4, 95);
        y = clamp(y, 3, 97);
        if (!inPoss) defenders.push(id);
      }
      let tg = teamToAbs(team.id, st.period, x, y);

      // Pull the player toward the ball events they're really involved in.
      const evs = S.pev.get(id);
      if (evs) {
        const { prev, next } = nearestEvents(evs, T);
        if (prev && prev.period === st.period && T - prev.t < 3500) {
          tg = lerpP(tg, prev.abs, (1 - (T - prev.t) / 3500) ** 2);
        }
        if (next && next.period === st.period && next.t - T < 5000) {
          tg = lerpP(tg, next.abs, ease(1 - (next.t - T) / 5000));
        }
      }
      targets.set(id, tg);
    }
    // The defending side presses the ball with its nearest one or two players.
    if (!inPoss && !ball.flight && !sp) {
      const ranked = defenders
        .map((id) => ({ id, d: dist(S.disp.get(id) || targets.get(id), ball) }))
        .sort((a, b) => a.d - b.d);
      const ownGoal = teamToAbs(team.id, st.period, 0, 50);
      const dir = { x: ownGoal.x - ball.x, y: ownGoal.y - ball.y };
      const len = Math.hypot(dir.x, dir.y) || 1;
      const spot = { x: ball.x + (dir.x / len) * 1.8, y: ball.y + (dir.y / len) * 1.8 };
      if (ranked[0] && ranked[0].d < 25) targets.set(ranked[0].id, lerpP(targets.get(ranked[0].id), spot, 0.8));
      if (ranked[1] && ranked[1].d < 20) targets.set(ranked[1].id, lerpP(targets.get(ranked[1].id), spot, 0.3));
    }
  }
  return targets;
}

function stepPlayers(targets, dtSim, snap, T) {
  for (const [id, tg] of targets) {
    const d = S.disp.get(id);
    if (!d || snap) { S.disp.set(id, { x: tg.x, y: tg.y }); continue; }
    const dx = tg.x - d.x, dy = tg.y - d.y;
    const gap = Math.hypot(dx, dy);
    if (gap < 1e-3 || dtSim <= 0) continue;
    const evs = S.pev.get(id);
    const soon = evs && (() => { const n = nearestEvents(evs, T).next; return n && n.t - T < 1500; })();
    const maxStep = (soon ? 13 : 8.5) * dtSim;
    const step = Math.min(gap, Math.max(gap * Math.min(1, dtSim * 2.2), 0), maxStep);
    d.x += (dx / gap) * step;
    d.y += (dy / gap) * step;
  }
  for (const id of [...S.disp.keys()]) if (!targets.has(id)) S.disp.delete(id);
}

// ---------------------------------------------------------------- rendering
const canvas = $('pitch');
const ctx = canvas.getContext('2d');
let view = { s: 8, ox: 0, oy: 0, W: 0, H: 0 };

function resize() {
  const r = $('stage').getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(200, r.width - 28), H = Math.max(150, r.height - 28);
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const m = 4;
  const s = Math.min(W / (PW + 2 * m), H / (PH + 2 * m));
  view = { s, ox: (W - PW * s) / 2, oy: (H - PH * s) / 2, W, H };
}
window.addEventListener('resize', resize);

const px = (x) => view.ox + x * view.s;
const py = (y) => view.oy + y * view.s;

function drawPitch() {
  const { s, W, H } = view;
  ctx.fillStyle = '#1a5a33';
  ctx.fillRect(0, 0, W, H);
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 ? '#22743f' : '#1f6a3a';
    ctx.fillRect(px((PW / stripes) * i), py(0), (PW / stripes) * s + 0.5, PH * s);
  }
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.lineWidth = Math.max(1.2, 0.12 * s);
  const rect = (x, y, w, h) => ctx.strokeRect(px(x), py(y), w * s, h * s);
  rect(0, 0, PW, PH);
  ctx.beginPath(); ctx.moveTo(px(PW / 2), py(0)); ctx.lineTo(px(PW / 2), py(PH)); ctx.stroke();
  ctx.beginPath(); ctx.arc(px(PW / 2), py(PH / 2), 9.15 * s, 0, Math.PI * 2); ctx.stroke();
  const dot = (x, y) => { ctx.beginPath(); ctx.arc(px(x), py(y), Math.max(1.5, 0.25 * s), 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); };
  dot(PW / 2, PH / 2);
  for (const left of [true, false]) {
    const gx = left ? 0 : PW, dir = left ? 1 : -1;
    rect(left ? 0 : PW - 16.5, PH / 2 - 20.16, 16.5, 40.32);
    rect(left ? 0 : PW - 5.5, PH / 2 - 9.16, 5.5, 18.32);
    dot(gx + dir * 11, PH / 2);
    ctx.beginPath();
    const a = Math.acos(5.5 / 9.15);
    if (left) ctx.arc(px(11), py(PH / 2), 9.15 * s, -a, a);
    else ctx.arc(px(PW - 11), py(PH / 2), 9.15 * s, Math.PI - a, Math.PI + a);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.fillRect(left ? px(-2) : px(PW), py(PH / 2 - 3.66), 2 * s, 7.32 * s);
    ctx.strokeRect(left ? px(-2) : px(PW), py(PH / 2 - 3.66), 2 * s, 7.32 * s);
  }
}

function drawPlayers(ball, carrierId) {
  const r = clamp(0.95 * view.s, 7, 15);
  for (const team of [S.home, S.away]) {
    for (const [id, d] of S.disp) {
      const info = S.info.get(id);
      if (!info || info.team !== team.id) continue;
      const kit = info.gk ? team.gkKit : team.kit;
      const X = px(d.x), Y = py(d.y);
      ctx.beginPath(); ctx.arc(X + 1.5, Y + 2, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fill();
      ctx.beginPath(); ctx.arc(X, Y, r, 0, Math.PI * 2); ctx.fillStyle = kit; ctx.fill();
      ctx.lineWidth = id === carrierId ? 2.5 : 1.4;
      ctx.strokeStyle = id === carrierId ? '#ffe066' : 'rgba(255,255,255,.9)';
      ctx.stroke();
      ctx.fillStyle = luminance(kit) > 0.45 ? '#111' : '#fff';
      ctx.font = `700 ${Math.round(r * 1.0)}px -apple-system, system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(info.jersey ?? '', X, Y + 0.5);
      if (view.s > 5) {
        ctx.font = `${id === carrierId ? 700 : 500} ${Math.round(clamp(view.s * 1.25, 9, 13))}px -apple-system, system-ui, sans-serif`;
        ctx.fillStyle = id === carrierId ? '#ffe066' : 'rgba(255,255,255,.82)';
        ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 3;
        ctx.fillText(info.short || '', X, Y + r + 9);
        ctx.shadowBlur = 0;
      }
    }
  }
}

function drawBall(ball) {
  const s = view.s;
  if (ball.flight && ball.A && ball.B) {
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = ball.A.kind === 'shot' ? 'rgba(255,170,60,.85)' : 'rgba(255,255,255,.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(px(ball.A.x), py(ball.A.y)); ctx.lineTo(px(ball.B.x), py(ball.B.y)); ctx.stroke();
    ctx.restore();
  }
  const r = clamp(0.5 * s, 3.5, 7) * (1 + ball.h * 0.05);
  ctx.beginPath(); ctx.arc(px(ball.x) + ball.h * 0.6, py(ball.y) + ball.h * 0.9 + 1.5, r * 0.9, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fill();
  ctx.beginPath(); ctx.arc(px(ball.x), py(ball.y), r, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.lineWidth = 1.2; ctx.strokeStyle = '#111'; ctx.stroke();
}

// ---------------------------------------------------------------- UI
function fmtLag(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

let bannerTimer = null;
function banner(html) {
  const b = $('banner');
  b.innerHTML = html;
  b.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => b.classList.remove('show'), 4500);
}

function renderHeader(st) {
  $('scoreNum').textContent = `${st.hs} – ${st.as}`;
  $('clock').textContent = `${st.clock}${st.period === 2 && st.clock !== 'FT' ? ' · 2nd' : ''}`;
  const lag = Date.now() - S.T;
  const status = S.match?.status;
  let text;
  if (S.error) text = `<span class="err">${S.error}</span>`;
  else if (S.mode === 'live') {
    const ht = /half/i.test(status?.detail || '') && status?.state === 'in';
    text = `<span class="live-dot"></span>${status?.state === 'post' ? 'Full time' : ht ? 'Half-time' : 'Live'} · <b>${fmtLag(lag)}</b> behind the real match`;
  } else text = `<span class="live-dot"></span>Replay · ${S.speed}×`;
  $('lag').innerHTML = text;
  $('app').classList.toggle('replay', S.mode !== 'live');
}

function renderStats() {
  if (!S.match) return;
  const h = S.home.stats, a = S.away.stats;
  const rows = [
    ['Possession %', 'possessionPct'], ['Shots', 'totalShots'], ['On target', 'shotsOnTarget'],
    ['Passes', 'totalPasses'], ['Corners', 'wonCorners'], ['Fouls', 'foulsCommitted'], ['Yellow cards', 'yellowCards'],
  ];
  $('stats').innerHTML = rows.map(([label, key]) => {
    const hv = Number(h[key] || 0), av = Number(a[key] || 0), tot = hv + av || 1;
    return `<div class="stat"><span>${h[key] ?? 0}</span><span class="lbl">${label}</span><span class="r">${a[key] ?? 0}</span>
      <div class="bar"><span style="width:${(hv / tot) * 100}%;background:${S.home.kit}"></span><span style="width:${(av / tot) * 100}%;background:${S.away.kit}"></span></div></div>`;
  }).join('');
}

function renderFeed(T) {
  if (!S.match) return;
  const items = [...S.match.commentary].sort((x, y) => x.seq - y.seq);
  let known = -Infinity;
  const visible = [];
  for (const c of items) {
    if (c.t) known = c.t;
    if ((c.t ?? known) <= T) visible.push(c);
  }
  if (visible.length === S.feedCount) return;
  const fresh = S.feedCount >= 0 && visible.length > S.feedCount && visible.length - S.feedCount < 4;
  S.feedCount = visible.length;
  $('feed').innerHTML = visible.reverse().map((c, idx) => {
    const cls = GOAL.test(c.type || '') ? 'goal' : /card/.test(c.type || '') ? 'card' : '';
    return `<div class="ev ${cls} ${fresh && idx === 0 ? 'new' : ''}"><span class="m">${c.clock || ''}</span><span>${escapeHtml(c.text || '')}</span></div>`;
  }).join('');
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function caption(T) {
  const i = lastAt(S.plays, T);
  let text = '';
  for (let k = i; k >= 0 && k > i - 6; k--) {
    const p = S.plays[k];
    if (T - p.t > 3000) break;
    if (GOAL.test(p.ty)) { text = ''; break; }
    const label = NOTABLE[p.ty];
    if (!label) continue;
    const who = S.info.get(p.pl[0]?.id)?.short;
    const team = p.tm === S.home.id ? S.home.abbr : p.tm === S.away.id ? S.away.abbr : '';
    text = p.ty === 'substitution'
      ? escapeHtml(p.txt)
      : `${who ? escapeHtml(who) + ' · ' : ''}${label}${team ? ` <span style="opacity:.6">${team}</span>` : ''}`;
    break;
  }
  const el = $('caption');
  if (text) el.innerHTML = text;
  el.style.opacity = text ? 1 : 0;
}

function checkGoals(prevT, T) {
  if (T - prevT > 15000 || T < prevT) return;
  const i0 = lastAt(S.plays, prevT), i1 = lastAt(S.plays, T);
  for (let k = i0 + 1; k <= i1; k++) {
    const p = S.plays[k];
    if (GOAL.test(p.ty) && S.lastGoalShown !== p.id) {
      S.lastGoalShown = p.id;
      const scorer = S.info.get(p.pl[0]?.id)?.name || '';
      const team = p.tm === S.home.id ? S.home.short : S.away.short;
      banner(`GOAL · ${escapeHtml(team)}<small>${escapeHtml(scorer)} ${p.ct} · ${p.hs}–${p.as}</small>`);
    }
  }
}

// ---------------------------------------------------------------- clock + loop
// Live mode plays at real speed a fixed distance behind the wall clock. That distance
// adapts to how stale the feed's newest event is when we fetch it (it arrives in
// batches), so the view rarely runs out of data and never has to fast-forward.
const ages = [];
function noteFeedAge() {
  const now = Date.now();
  ages.push({ at: now, age: now - S.latestT });
  while (ages.length && now - ages[0].at > 6 * 60000) ages.shift();
  const worst = Math.max(...ages.map((a) => a.age));
  const want = clamp(worst + 8000, 15000, 10 * 60000);
  S.delay = S.delay ? (want > S.delay ? want : lerp(S.delay, want, 0.15)) : want;
}
const liveTarget = () => Math.min(Date.now() - (S.delay || 60000), S.latestT);
let lastFrame = performance.now();

function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!S.home || !S.kf.length) { requestAnimationFrame(frame); return; }
  const prevT = S.T;
  let rate = 0;
  if (S.playing) {
    rate = S.speed;
    if (S.mode === 'live') {
      const diff = liveTarget() - S.T;
      rate = Math.abs(diff) < 20000 ? clamp(1 + diff / 20000, 0.8, 1.2) : clamp(1 + diff / 15000, 0, 4);
      if (S.latestT - S.T < 1500) rate = Math.min(rate, 0.5);
    }
    S.T = Math.min(S.T + dt * 1000 * rate, S.latestT);
    // Jump over long dead spells like half-time.
    const i = lastAt(S.kf, S.T);
    const A = S.kf[i], B = S.kf[i + 1];
    if (A && B && B.t - A.t > 90000 && S.T > A.t + 8000 && S.T < B.t - 3000) S.T = B.t - 3000;
  }
  const jumped = Math.abs(S.T - prevT) > 4000 || S.disp.size === 0 || S.snap;
  S.snap = false;
  const st = stateAt(S.T);
  const ball = ballAt(S.T);
  const targets = targetsAt(S.T, ball, st);
  stepPlayers(targets, dt * rate, jumped, S.T);

  let carrier = null, best = 2.6;
  for (const [id, d] of S.disp) {
    if (S.info.get(id)?.team !== st.poss) continue;
    const dd = dist(d, ball);
    if (dd < best && !ball.flight) { best = dd; carrier = id; }
  }

  drawPitch();
  drawPlayers(ball, carrier);
  drawBall(ball);
  renderHeader(st);
  renderFeed(S.T);
  caption(S.T);
  if (S.playing) checkGoals(prevT, S.T);

  const scrub = $('scrub');
  if (document.activeElement !== scrub && S.latestT > S.firstT) {
    scrub.value = Math.round(((S.T - S.firstT) / (S.latestT - S.firstT)) * 1000);
  }
  requestAnimationFrame(frame);
}

function seek(T, mode = 'replay') {
  S.T = clamp(T, S.firstT, S.latestT);
  S.mode = mode;
  S.snap = true;
  S.feedCount = -1;
  S.lastGoalShown = null;
}

$('btnStart').onclick = () => seek(S.firstT);
$('btnBack').onclick = () => seek(S.T - 30000);
$('btnFwd').onclick = () => (S.T + 30000 >= liveTarget() ? goLive() : seek(S.T + 30000));
$('btnPlay').onclick = () => {
  S.playing = !S.playing;
  if (!S.playing && S.mode === 'live') S.mode = 'replay';
  $('btnPlay').textContent = S.playing ? '⏸' : '▶';
};
$('btnSpeed').onclick = () => {
  const speeds = [1, 2, 4, 8];
  S.speed = speeds[(speeds.indexOf(S.speed) + 1) % speeds.length];
  $('btnSpeed').textContent = `${S.speed}×`;
  if (S.mode === 'live') S.mode = 'replay';
};
$('btnLive').onclick = () => goLive();
$('scrub').oninput = (e) => {
  const v = Number(e.target.value);
  if (v >= 995) return goLive();
  seek(S.firstT + (v / 1000) * (S.latestT - S.firstT));
};
function goLive() {
  S.mode = 'live'; S.playing = true; S.speed = 1;
  S.T = Math.max(S.T, liveTarget() - 2000);
  S.feedCount = -1;
  $('btnPlay').textContent = '⏸';
  $('btnSpeed').textContent = '1×';
}
setInterval(() => $('btnLive').classList.toggle('on', S.mode === 'live'), 300);

// ---------------------------------------------------------------- polling
async function loadMatch() {
  try {
    S.match = await api(`/api/match?event=${S.event}`);
    setupTeams();
    renderStats();
    S.feedCount = -1;
    S.error = null;
  } catch (e) { S.error = 'Match feed unavailable, retrying'; console.error(e); }
}

async function loadPlays() {
  try {
    const { plays } = await api(`/api/plays?event=${S.event}`);
    const sig = `${plays.length}:${plays[plays.length - 1]?.id}`;
    if (sig !== S.playsSig) {
      processPlays(plays);
      S.playsSig = sig;
    }
    if (S.match?.status?.state === 'in' && !/half/i.test(S.match.status.detail || '')) noteFeedAge();
    S.error = null;
  } catch (e) { S.error = 'Event feed unavailable, retrying'; console.error(e); }
}

async function init() {
  resize();
  const games = await api('/api/scoreboard').catch(() => []);
  const sel = $('matchSelect');
  if (!S.event) {
    const pick = games.find((g) => g.state === 'in' && /chelsea/i.test(g.name))
      || games.find((g) => g.state === 'in')
      || games.find((g) => /chelsea/i.test(g.name))
      || games[0];
    S.event = pick?.id;
  }
  sel.innerHTML = games.map((g) => `<option value="${g.id}">${escapeHtml(g.short)} · ${escapeHtml(g.detail || '')}</option>`).join('');
  if (S.event && !games.some((g) => g.id === S.event)) sel.insertAdjacentHTML('afterbegin', `<option value="${S.event}">Event ${S.event}</option>`);
  sel.value = S.event;
  sel.onchange = () => { location.search = `?event=${sel.value}`; };
  if (!S.event) { $('lag').textContent = 'No Premier League match found today.'; return; }

  await loadMatch();
  await loadPlays();
  if (S.match?.status?.state === 'post' || S.match?.status?.state === 'pre') { S.mode = 'replay'; S.T = S.firstT; }
  else S.T = liveTarget();
  setInterval(loadPlays, 10000);
  setInterval(loadMatch, 15000);
  requestAnimationFrame(frame);
}

init();
