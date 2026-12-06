// Turns a match record (summary + plays) into everything the view needs.
//
// Coordinates: every on-ball event has x/y in "team frame" (0-100; x runs from the
// acting team's own goal to the goal it attacks, y from that team's right touchline
// to its left). We convert to an absolute frame in metres (105 x 68) where the home
// side attacks left-to-right in the first half.

import { S, PW, PH, settings, clamp, lerp, lerpP, dist, ease, lastAt } from './state.js';

export const PASSLIKE = new Set(['pass', 'cross', 'free-kick', 'throw-in', 'goal-kick', 'corner-kick', 'kickoff']);
export const SHOT = /^(shot|goal(?!-kick)|penalty|own-goal)/;
const FLIP_POSS = new Set(['foul', 'out', 'dispossessed', 'offside', 'attempted-tackle']);
const NO_POSS = new Set(['yellow-card', 'red-card', 'second-yellow-card', 'start-delay', 'end-delay', 'assists-shot',
  'assist', 'substitution', 'halftime', 'end-regular-time', 'drop-of-ball', 'corner-awarded', 'blocked-pass', 'kickoff']);
const NO_ACTOR = new Set(['corner-awarded', 'offside', 'assists-shot', 'assist']);
const THREAT_TYPES = /^(pass|cross|take-on|ball-touch|shot|goal(?!-kick)|free-kick|corner-kick|penalty)/;

// Restarts after the ball has gone dead: the ball is placed, not dribbled there.
export const isRestart = (p) => p.ty === 'throw-in' || p.ty === 'goal-kick' || p.ty === 'free-kick' || p.ty === 'corner-kick'
  || p.ty === 'kickoff' || (PASSLIKE.has(p.ty) && p.x !== null && ((p.x >= 98.5 && (p.y <= 2 || p.y >= 98)) || (Math.abs(p.x - 50) < 1.5 && Math.abs(p.y - 50) < 1.5)))
  || (SHOT.test(p.ty) && (p.pen || /free kick/i.test(p.txt || '')));

export const isGoal = (p) => (/^goal(?!-kick)/.test(p.ty) || p.ty === 'own-goal' || p.ty === 'penalty---scored') && p.ty !== 'goal-kick';
export const isCardType = (ty) => ty === 'yellow-card' || ty === 'red-card' || ty === 'second-yellow-card';

// ---------------------------------------------------------------- frames
export function teamToAbs(team, period, x, y) {
  let ax = x, ay = 100 - y;
  if (team === S.away.id) { ax = 100 - x; ay = y; }
  if (period % 2 === 0) { ax = 100 - ax; ay = 100 - ay; }
  return { x: (ax * PW) / 100, y: (ay * PH) / 100 };
}

export function absToTeam(team, period, X, Y) {
  let ax = (X / PW) * 100, ay = (Y / PH) * 100;
  if (period % 2 === 0) { ax = 100 - ax; ay = 100 - ay; }
  return team === S.away.id ? { x: 100 - ax, y: ay } : { x: ax, y: 100 - ay };
}

export const otherTeam = (id) => (id === S.home.id ? S.away.id : S.home.id);
export const teamOf = (id) => (id === S.home.id ? S.home : S.away);

// ---------------------------------------------------------------- colours
export function luminance(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function colourDistance(a, b) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  return Math.hypot(((pa >> 16) & 255) - ((pb >> 16) & 255), ((pa >> 8) & 255) - ((pb >> 8) & 255), (pa & 255) - (pb & 255));
}
const hex = (c, fallback) => '#' + String(c || fallback).replace('#', '').padStart(6, '0').slice(0, 6);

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
export const isDefender = (pos = '') => rank(pos) <= 1.5 && pos !== 'G';
function side(pos = '') {
  if (/^L/.test(pos)) return 2;
  if (/-L$/.test(pos)) return 1;
  if (/^R/.test(pos)) return -2;
  if (/-R$/.test(pos)) return -1;
  return 0;
}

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

export function setupTeams() {
  const [h, a] = ['home', 'away'].map((ha) => S.match.teams.find((t) => t.homeAway === ha));
  h.kitColor = hex(h.kit || h.color, '1d4fd8');
  a.kitColor = hex(a.kit || a.color, 'd11317');
  if (colourDistance(h.kitColor, a.kitColor) < 100) {
    const alt = hex(a.alt, 'ffffff');
    a.kitColor = colourDistance(alt, h.kitColor) > 100 ? alt : luminance(h.kitColor) > 0.4 ? '#1b1f2a' : '#f4f4f4';
  }
  const gkPalette = ['#f2c94c', '#2dd4bf', '#a78bfa', '#111827', '#f97316', '#ec4899'];
  const pickGk = (avoid) => gkPalette.find((c) => avoid.every((k) => colourDistance(c, k) > 120)) || '#f2c94c';
  h.gkColor = pickGk([h.kitColor, a.kitColor]);
  a.gkColor = pickGk([h.kitColor, a.kitColor, h.gkColor]);
  for (const t of [h, a]) {
    t.textColor = luminance(t.kitColor) > 0.42 ? '#111' : '#fff';
    t.gkText = luminance(t.gkColor) > 0.42 ? '#111' : '#fff';
  }
  S.home = h;
  S.away = a;
  const info = new Map();
  for (const team of [h, a]) {
    const slots = computeSlots(team);
    for (const p of team.players) {
      info.set(p.id, { ...p, team: team.id, gk: p.pos === 'G', slot: slots.get(p.id) || null, replaces: null });
    }
  }
  S.info = info;
}

// ---------------------------------------------------------------- processing
export function processRecord(rec) {
  S.rec = rec;
  S.match = rec.match;
  setupTeams();
  // ESPN stamps events to the whole second. Keep the original as `wall`, and
  // re-time everything onto a display clock (`t`) where the ball never has to
  // travel faster than a real ball could between two events.
  const plays = rec.plays.filter((p) => p.t || p.wall).map((p) => {
    if (p.wall === undefined) p.wall = p.t;
    return p;
  }).sort((a, b) => a.wall - b.wall || a.i - b.i);
  S.plays = plays;

  // Score progression, so we know who scored each goal (own goals included).
  let hs = 0, as = 0;
  for (const p of plays) {
    p._prev = [hs, as];
    if (p.hs !== null && p.as !== null) { hs = p.hs; as = p.as; }
    p._score = [hs, as];
  }

  // Ball keyframes on the display clock.
  const kf = [];
  let prevEnd = null;   // where and when the ball last came to rest or arrived
  let clock = -Infinity; // display time of the latest play of any kind
  for (const p of plays) {
    const positioned = p.x !== null && p.y !== null && p.tm && p.p;
    // Events happen somewhere inside their stamped second; the middle is the best guess.
    const wall = p.wall + 500;
    if (!positioned) {
      p.t = Math.max(wall, clock);
      clock = p.t;
      continue;
    }
    const a = teamToAbs(p.tm, p.p, p.x, p.y);
    let t = Math.max(wall, clock);
    if (prevEnd && prevEnd.p === p.p) {
      const d = dist(prevEnd, a);
      const v = d > 8 ? 24 : 7; // kicked vs dribbled
      t = Math.max(t, prevEnd.t + Math.max(120, (d / v) * 1000));
    }
    p.t = p._t = t;
    p._abs = a;
    const node = { t, x: a.x, y: a.y, play: p, kind: 'touch', h: 0, restart: isRestart(p) };
    kf.push(node);
    prevEnd = { t, x: a.x, y: a.y, p: p.p };
    clock = t;
    if (p.x2 !== null && p.y2 !== null && (PASSLIKE.has(p.ty) || SHOT.test(p.ty))) {
      const goal = isGoal(p);
      const b = goal ? teamToAbs(p.tm, p.p, 101.7, clamp(p.y2, 45.5, 54.5)) : teamToAbs(p.tm, p.p, p.x2, p.y2);
      const d = dist(a, b);
      const shot = SHOT.test(p.ty);
      const v = shot ? 27 : d > 30 ? 21 : d > 12 ? 16 : 12;
      const te = t + Math.max(220, (d / v) * 1000);
      node.kind = shot ? 'shot' : 'pass';
      node.h = !shot && (d > 28 || p.ty === 'cross') ? Math.min(9, d / 5) : 0;
      kf.push({ t: te, x: b.x, y: b.y, play: p, kind: goal ? 'net' : 'end', h: 0 });
      prevEnd = { t: te, x: b.x, y: b.y, p: p.p };
      clock = te;
    }
  }
  S.kf = kf;
  const pos = plays.filter((p) => p.x !== null && p.y !== null && p.tm && p.p);
  S.firstT = plays[0]?.t || 0;
  S.latestT = plays.length ? plays[plays.length - 1].t : 0;

  // Commentary follows the display clock too: a line appears when its play does
  // (for shots and goals, when the ball arrives).
  const shownAt = new Map();
  for (const f of kf) shownAt.set(f.play.id, f.t);
  const byId = new Map(plays.map((q) => [q.id, q]));
  for (const c of S.match.commentary || []) {
    if (c.wall === undefined) c.wall = c.t;
    const p = c.playId && byId.get(c.playId);
    c.t = c.playId && shownAt.has(c.playId) ? shownAt.get(c.playId) : p ? p.t : c.wall ? c.wall + 500 : null;
  }

  // Pass completion: the next on-ball event belongs to the same side.
  for (let k = 0; k < pos.length; k++) {
    const p = pos[k];
    if (p.ty !== 'pass' && p.ty !== 'cross') continue;
    const n = pos[k + 1];
    p._ok = !!n && ((n.tm === p.tm && !['out', 'offside', 'dispossessed'].includes(n.ty)) || (n.ty === 'foul' && n.tm !== p.tm));
  }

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
    const e = { t: p._t, x, y, period: p.p, abs: teamToAbs(team, p.p, x, y), ty: p.ty };
    if (!pev.has(actor.id)) pev.set(actor.id, []);
    pev.get(actor.id).push(e);
  }
  S.pev = pev;

  buildSetPieces(plays);
  buildIncidents(plays);
  buildWindows(plays);
  buildMyHighlights();
  buildCumulative(plays);
  buildMomentum(plays);
}

function buildSetPieces(plays) {
  const STOPS = new Set(['corner-awarded', 'out', 'foul', 'save', 'shot-blocked', 'clear', 'offside', 'punch']);
  const sp = [];
  for (let k = 0; k < plays.length; k++) {
    const p = plays[k];
    if (p.x === null || !p.tm) continue;
    const kick = p._t || p.t;
    const prev = plays[k - 1];
    const centre = Math.abs(p.x - 50) < 2 && Math.abs(p.y - 50) < 2 && PASSLIKE.has(p.ty);
    if (centre && (!prev || prev.p !== p.p || isGoal(prev) || prev.ty === 'assist' || kick - (prev._t || prev.t) > 30000)) {
      sp.push({ start: kick - 30000, kick, end: kick + 1000, team: p.tm, taker: p.pl[0]?.id, kind: 'kickoff', x: 50, y: 50 });
      continue;
    }
    if (p.pen && SHOT.test(p.ty)) {
      let start = kick - 45000;
      for (let j = k - 1; j >= 0 && kick - plays[j].t < 180000; j--) {
        if (plays[j].ty === 'foul') { start = Math.max(plays[j].t + 4000, kick - 150000); break; }
      }
      sp.push({ start, kick, end: kick + 1500, team: p.tm, taker: p.pl[0]?.id, kind: 'penalty', x: 88.5, y: 50 });
      continue;
    }
    const corner = PASSLIKE.has(p.ty) && p.ty !== 'throw-in' && p.x >= 98.5 && (p.y <= 2 || p.y >= 98);
    const fk = (p.ty === 'free-kick' && p.x >= 66) || (SHOT.test(p.ty) && /free kick/i.test(p.txt));
    if (!corner && !fk) continue;
    let start = kick - 25000;
    for (let j = k - 1; j >= 0 && p.t - plays[j].t < 60000; j--) {
      if (STOPS.has(plays[j].ty)) { start = Math.max((plays[j]._t || plays[j].t) + 1500, kick - 45000); break; }
    }
    sp.push({ start, kick, end: kick + (corner ? 5000 : 3500), team: p.tm, taker: p.pl[0]?.id, kind: corner ? 'corner' : 'freekick', x: p.x, y: p.y });
  }
  S.setPieces = sp;
}

function findByName(name) {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  for (const info of S.info.values()) if (info.name?.toLowerCase() === n) return info.id;
  return null;
}

function buildIncidents(plays) {
  S.subs = [];
  S.reds = [];
  S.cards = [];
  S.injuries = [];
  S.offsides = [];
  S.goals = [];
  S.markers = [];
  let lastPeriod = 1;
  for (let k = 0; k < plays.length; k++) {
    const p = plays[k];
    if (p.p && p.p !== lastPeriod) {
      S.markers.push({ t: p.t, kind: 'period', label: p.p === 2 ? 'Second half' : `Period ${p.p}` });
      lastPeriod = p.p;
    }
    if (p.ty === 'substitution') {
      const on = p.pl.find((q) => q.r === 'subbed-in')?.id;
      const off = p.pl.find((q) => q.r === 'subbed-out')?.id;
      if (on && off) {
        const team = S.info.get(on)?.team || p.tm;
        S.subs.push({ t: p.t, on, off, team });
        const info = S.info.get(on);
        if (info) info.replaces = off;
        S.markers.push({ t: p.t, kind: 'sub', team, label: `${S.info.get(on)?.short || ''} on for ${S.info.get(off)?.short || ''}` });
      }
    }
    if (isCardType(p.ty) || p.red) {
      const id = p.pl[0]?.id;
      const kind = p.ty === 'yellow-card' && !p.red ? 'yellow' : 'red';
      if (id) {
        S.cards.push({ t: p.t, id, kind, team: S.info.get(id)?.team || p.tm });
        if (kind === 'red') S.reds.push({ t: p.t, id });
        S.markers.push({ t: p.t, kind, team: S.info.get(id)?.team || p.tm, label: `${S.info.get(id)?.short || ''} ${kind} card` });
      }
    }
    if (p.ty === 'start-delay' && /injur/i.test(p.txt)) {
      const name = p.txt.match(/injury\s+(.+?)\s*\(/i)?.[1];
      const id = findByName(name);
      const end = plays.slice(k + 1).find((q) => q.ty === 'end-delay' || (q.x !== null && q.t - p.t > 5000));
      if (id) S.injuries.push({ t: p.t, end: end ? end.t : p.t + 90000, id });
    }
    if (p.ty === 'offside' && p.x !== null) {
      const a = teamToAbs(p.tm, p.p, p.x2 ?? p.x, p.y2 ?? p.y);
      S.offsides.push({ t: p._t || p.t, x: a.x, y: a.y, team: p.tm });
    }
    if (isGoal(p)) {
      const [ph, pa] = p._prev, [h, a] = p._score;
      const team = h > ph ? S.home.id : a > pa ? S.away.id : p.og ? otherTeam(p.tm) : p.tm;
      const assistPlay = plays.slice(Math.max(0, k - 3), k + 4).find((q) => q.ty === 'assist' && Math.abs(q.t - p.t) < 3000);
      const scorer = p.pl[0]?.id;
      const goalKf = S.kf.find((f) => f.play === p && f.kind === 'net');
      S.goals.push({
        t: goalKf?.t || p._t || p.t, playT: p.t, team, scorer, assist: assistPlay?.pl[0]?.id || null,
        ct: p.ct, score: [h, a], og: p.og || p.ty === 'own-goal', pen: p.pen, period: p.p, play: p,
      });
      S.markers.push({ t: p.t, kind: 'goal', team, label: `${S.info.get(scorer)?.short || 'Goal'} ${p.ct}` });
    }
  }
  S.var = (S.match.commentary || [])
    .filter((c) => c.t && /\bVAR\b/.test(c.text || ''))
    .map((c) => ({ t: c.t, text: c.text }));
}

function mergeWindows(list) {
  list.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const w of list) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1] + 3000) last[1] = Math.max(last[1], w[1]);
    else out.push([...w]);
  }
  return out.map(([from, to]) => ({ from, to }));
}

function buildWindows(plays) {
  const key = [], ext = [], comp = [];
  // Comprehensive also shows every time a side works the ball into the box.
  for (const p of plays) {
    if (p.x === null || !p.tm || !THREAT_TYPES.test(p.ty)) continue;
    if (p.x >= 83 && p.y >= 21 && p.y <= 79) comp.push([(p._t || p.t) - 9000, (p._t || p.t) + 3000]);
  }
  for (const p of plays) {
    const t = p._t || p.t;
    const goal = isGoal(p);
    const big = goal || (p.xg ?? 0) >= 0.2 || p.pen || p.red || p.ty === 'red-card' || (p.ty === 'shot-on-target' && (p.xg ?? 0) >= 0.08);
    const w = [t - 14000, t + (goal ? 9000 : 4000)];
    if (big) { key.push(w); ext.push(w); continue; }
    if (SHOT.test(p.ty)) ext.push([t - 12000, t + 3500]);
    else if (p.ty === 'yellow-card' || p.ty === 'substitution') ext.push([t - 4000, t + 3000]);
  }
  for (const sp of S.setPieces) if (sp.kind === 'corner' || sp.kind === 'freekick' || sp.kind === 'penalty') ext.push([sp.kick - 7000, sp.end + 3000]);
  S.windows = { key: mergeWindows(key), extended: mergeWindows(ext), comprehensive: mergeWindows([...ext, ...comp]) };
}

// ---------------------------------------------------------------- my highlights
// The kinds of moment a viewer can choose to see in "My highlights".
export const HIGHLIGHT_TYPES = [
  { key: 'goals', label: 'Goals' },
  { key: 'onTarget', label: 'Shots on target', hint: 'Saved or scored' },
  { key: 'shots', label: 'All shots', hint: 'Including blocked and off target' },
  { key: 'bigChances', label: 'Big chances', hint: 'Shots with an xG of 0.2 or more' },
  { key: 'penalties', label: 'Penalties' },
  { key: 'reds', label: 'Red cards' },
  { key: 'yellows', label: 'Yellow cards' },
  { key: 'corners', label: 'Corners' },
  { key: 'freeKicks', label: 'Free kicks near goal' },
  { key: 'var', label: 'VAR checks' },
  { key: 'offsides', label: 'Offsides' },
  { key: 'subs', label: 'Substitutions' },
];

// Every moment in the match that could be a highlight, with its kinds.
function collectMoments() {
  const out = [];
  const name = (id) => S.info.get(id)?.short || '';
  const minute = (t) => S.plays[lastAt(S.plays, t)]?.ct || '';
  for (const p of S.plays) {
    if (!SHOT.test(p.ty)) continue;
    const goal = isGoal(p);
    const t = p._t || p.t;
    const end = goal ? (S.goals.find((g) => g.play === p)?.t || t) : (S.kf.find((f) => f.play === p && f.kind !== 'touch')?.t || t);
    const who = name(p.pl[0]?.id);
    const types = ['shots'];
    if (goal) types.push('goals');
    if (p.ty === 'shot-on-target' || (goal && !p.og)) types.push('onTarget');
    if ((p.xg ?? 0) >= 0.2) types.push('bigChances');
    if (p.pen) types.push('penalties');
    const what = goal ? `Goal${p.og ? ' (own goal)' : ''}` : p.ty === 'shot-on-target' ? 'Shot saved' : p.ty === 'shot-blocked' ? 'Shot blocked' : 'Shot wide';
    out.push({ t, end, types, team: p.tm, ct: p.ct, kind: goal ? 'goal' : 'shot', text: `${what}: ${who}`, xg: p.xg });
  }
  for (const c of S.cards) {
    // Start from the foul that earned the card, when there is one shortly before.
    let foul = null;
    for (let k = lastAt(S.plays, c.t); k >= 0 && c.t - S.plays[k].t < 120000; k--) {
      const q = S.plays[k];
      if (q.ty === 'foul' && q.pl.some((x) => x.id === c.id)) { foul = q; break; }
    }
    const t = foul ? (foul._t || foul.t) : c.t;
    out.push({ t, end: c.t, types: [c.kind === 'red' ? 'reds' : 'yellows'], team: c.team, ct: minute(c.t), kind: c.kind, text: `${c.kind === 'red' ? 'Red' : 'Yellow'} card: ${name(c.id)}` });
  }
  for (const sp of S.setPieces) {
    if (sp.kind !== 'corner' && sp.kind !== 'freekick') continue;
    out.push({ t: sp.kick, end: sp.end, types: [sp.kind === 'corner' ? 'corners' : 'freeKicks'], team: sp.team, ct: minute(sp.kick), kind: sp.kind, text: `${sp.kind === 'corner' ? 'Corner' : 'Free kick'}: ${teamOf(sp.team).short}` });
  }
  for (const v of S.var) out.push({ t: v.t, end: v.t + 4000, types: ['var'], team: null, ct: minute(v.t), kind: 'var', text: v.text.replace(/^VAR Decision:\s*/i, 'VAR: ') });
  for (const o of S.offsides) out.push({ t: o.t, end: o.t, types: ['offsides'], team: o.team, ct: minute(o.t), kind: 'offside', text: `Offside: ${teamOf(o.team).short}` });
  for (const s of S.subs) out.push({ t: s.t, end: s.t + 2000, types: ['subs'], team: s.team, ct: minute(s.t), kind: 'sub', text: `${name(s.on)} on for ${name(s.off)}` });
  return out.sort((a, b) => a.t - b.t);
}

// Rebuilds the "My highlights" reel from the viewer's chosen kinds of moment.
export function buildMyHighlights() {
  if (!S.home) return [];
  const want = new Set(settings.myHighlights || []);
  const before = (settings.hlBefore ?? 12) * 1000;
  const after = (settings.hlAfter ?? 4) * 1000;
  S.moments = collectMoments();
  S.myMoments = S.moments.filter((m) => m.types.some((k) => want.has(k)));
  S.windows.custom = mergeWindows(S.myMoments.map((m) => [m.t - before, m.end + after + (m.kind === 'goal' ? 6000 : 0)]));
  return S.myMoments;
}

export function momentCounts() {
  const counts = Object.fromEntries(HIGHLIGHT_TYPES.map((h) => [h.key, 0]));
  for (const m of S.moments || []) for (const k of m.types) counts[k] = (counts[k] || 0) + 1;
  return counts;
}

// Running team stats after each play, so stats can be shown as of any moment.
function buildCumulative(plays) {
  const blank = () => ({ shots: 0, onTarget: 0, xg: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, offsides: 0, passes: 0, passOk: 0, saves: 0, tackles: 0, goals: 0 });
  const cur = { [S.home.id]: blank(), [S.away.id]: blank() };
  S.cum = plays.map((p) => {
    const t = cur[p.tm];
    if (t) {
      if (SHOT.test(p.ty)) {
        t.shots++;
        if (p.ty === 'shot-on-target' || isGoal(p)) t.onTarget++;
        t.xg += p.xg || 0;
      }
      if (p.ty === 'corner-awarded') t.corners++;
      if (p.ty === 'foul') t.fouls++;
      if (p.ty === 'offside') t.offsides++;
      if (p.ty === 'pass' || p.ty === 'cross') { t.passes++; if (p._ok) t.passOk++; }
      if (p.ty === 'save') t.saves++;
      if (p.ty === 'tackle') t.tackles++;
    }
    if (isCardType(p.ty)) {
      const id = p.pl[0]?.id;
      const team = cur[S.info.get(id)?.team || p.tm];
      if (team) { if (p.ty === 'yellow-card' && !p.red) team.yellows++; else team.reds++; }
    }
    cur[S.home.id].goals = p._score[0];
    cur[S.away.id].goals = p._score[1];
    return { [S.home.id]: { ...cur[S.home.id] }, [S.away.id]: { ...cur[S.away.id] } };
  });
}

export function statsAt(T) {
  const i = lastAt(S.plays, T);
  const blank = { shots: 0, onTarget: 0, xg: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, offsides: 0, passes: 0, passOk: 0, saves: 0, tackles: 0, goals: 0 };
  return i >= 0 ? S.cum[i] : { [S.home.id]: blank, [S.away.id]: blank };
}

// Attacking threat per match minute for the momentum graph.
function buildMomentum(plays) {
  const mins = new Map();
  for (const p of plays) {
    if (!p.tm || p.x === null || p.c === null || !THREAT_TYPES.test(p.ty)) continue;
    let v = 0;
    if (p.x >= 66) v = 1;
    if (p.x >= 83 && p.y >= 21 && p.y <= 79) v = 2.5;
    if (SHOT.test(p.ty)) v = 3 + 25 * (p.xg || 0.03);
    if (isGoal(p)) v += 6;
    if (!v) continue;
    const m = Math.min(p.p === 1 ? 45 : 200, Math.floor(p.c / 60));
    if (!mins.has(m)) mins.set(m, { m, h: 0, a: 0, t: p.t });
    const b = mins.get(m);
    if (p.tm === S.home.id) b.h += v; else b.a += v;
    b.t = p.t;
  }
  const out = [];
  const max = Math.max(45, ...mins.keys());
  let lastT = S.firstT;
  for (let m = 0; m <= max; m++) {
    const b = mins.get(m) || { m, h: 0, a: 0, t: null };
    if (b.t) lastT = b.t;
    out.push({ m, h: b.h, a: b.a, t: b.t || lastT });
  }
  // Light smoothing.
  S.momentum = out.map((b, i) => {
    const w = out.slice(Math.max(0, i - 1), i + 2);
    return { ...b, v: w.reduce((s, x) => s + x.h - x.a, 0) / w.length };
  });
}

// ---------------------------------------------------------------- state at time T
export function stateAt(T) {
  const i = lastAt(S.plays, T);
  const last = i >= 0 ? S.plays[i] : null;
  let period = 1, clock = "0'";
  const [hs, as] = last ? last._score : [0, 0];
  if (last) {
    period = last.p || 1;
    clock = last.ct || clock;
    if (last.ty === 'halftime') clock = 'HT';
    if (last.ty === 'end-regular-time' || last.ty === 'full-time') clock = 'FT';
  }
  const pi = lastAt(S.poss, T);
  return { hs, as, period, clock, poss: pi >= 0 ? S.poss[pi].team : S.home.id, last, idx: i };
}

// The match clock to the second. ESPN gives seconds elapsed (capped at 45:00 and
// 90:00 during added time), so between events the clock runs on the display
// clock and added time is counted from when the half reached 45 or 90 minutes.
const fmtClock = (secs) => `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
export function matchClock(T) {
  const i = lastAt(S.plays, T);
  if (i < 0) return { main: '00:00', added: '', phase: 'Kick-off', stopped: true };
  const p = S.plays[i];
  if (p.ty === 'halftime') return { main: '45:00', added: '', phase: 'Half-time', stopped: true };
  if (p.ty === 'end-regular-time' || p.ty === 'full-time' || p.ty === 'end-extra-time') return { main: '90:00', added: '', phase: 'Full time', stopped: true };
  let k = i;
  while (k >= 0 && S.plays[k].c == null) k--;
  if (k < 0) return { main: '00:00', added: '', phase: '1st half', stopped: false };
  const q = S.plays[k];
  const period = q.p || 1;
  const cap = period === 1 ? 2700 : period === 2 ? 5400 : period === 3 ? 6300 : 7200;
  const phase = period === 1 ? '1st half' : period === 2 ? '2nd half' : 'Extra time';
  let next = null;
  for (let j = i + 1; j < S.plays.length && j < i + 40; j++) if (S.plays[j].c != null) { next = S.plays[j]; break; }
  if (q.c < cap) {
    let secs = q.c + (T - q.t) / 1000;
    if (next && next.p === period) secs = Math.min(secs, Math.max(q.c, next.c));
    if (secs < cap) return { main: fmtClock(secs), added: '', phase, stopped: false };
  }
  // Added time: find when this half's clock reached the cap.
  let reach = null;
  for (let j = k; j >= 0; j--) {
    const r = S.plays[j];
    if (r.p !== period) break;
    if (r.c != null && r.c < cap) { reach = r.t + (cap - r.c) * 1000; break; }
  }
  const extra = Math.max(0, reach ? (T - reach) / 1000 : 0);
  return { main: fmtClock(cap), added: `+${Math.floor(extra / 60)}:${String(Math.floor(extra % 60)).padStart(2, '0')}`, phase, stopped: false };
}

// ---------------------------------------------------------------- timeline
// The match laid out for the scrubber: each half end to end with a small gap for
// the break, so half-time takes no room. A half in progress (or still to come in a
// live game) is drawn at full length so the bar doesn't rescale as play goes on.
let tlCache = { key: '', model: null };
export function timeline() {
  const live = S.match?.status?.state === 'in';
  const key = `${S.sig}:${live}`;
  if (tlCache.key === key) return tlCache.model;
  const segs = [];
  for (const p of S.plays) {
    if (!p.p) continue;
    let s = segs.find((x) => x.p === p.p);
    if (!s) segs.push((s = { p: p.p, from: p.t, to: p.t }));
    if (p.t < s.from) s.from = p.t;
    if (p.t > s.to) s.to = p.t;
  }
  segs.sort((a, b) => a.p - b.p);
  const full = (p) => (p <= 2 ? 48 : 16) * 60000;
  if (live && segs.length === 1) segs.push({ p: 2, from: null, to: null });
  for (const s of segs) {
    const last = s === segs[segs.length - 1] || s.from === null;
    s.len = s.from === null ? full(s.p) : live && last ? Math.max(s.to - s.from, full(s.p)) : s.to - s.from;
    s.len = Math.max(s.len, 60000);
  }
  const played = segs.reduce((a, s) => a + s.len, 0);
  const gap = played * 0.018;
  let off = 0;
  for (const s of segs) { s.off = off; off += s.len + gap; }
  const total = off - gap;
  const model = {
    segs, total, gap,
    // Display time -> fraction along the bar.
    toPos(T) {
      for (let i = segs.length - 1; i >= 0; i--) {
        const s = segs[i];
        if (s.from !== null && T >= s.from) return Math.min(s.off + Math.min(T - s.from, s.len), total) / total;
      }
      return 0;
    },
    // Fraction along the bar -> display time (only times that have happened).
    fromPos(f) {
      const x = clamp(f, 0, 1) * total;
      let best = segs[0];
      for (const s of segs) if (x >= s.off - gap / 2) best = s;
      if (best.from === null) return S.latestT;
      return clamp(best.from + clamp(x - best.off, 0, best.len), S.firstT, S.latestT);
    },
  };
  tlCache = { key, model };
  return model;
}

export function ballAt(T) {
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
  if (gap > 25000) return T < A.t + 6000 ? { x: A.x, y: A.y, h: 0, A, B, dead: true } : { x: B.x, y: B.y, h: 0, A, B, dead: true };
  const d = dist(A, B);
  if (d < 0.4) return { x: A.x, y: A.y, h: 0, A, B };
  const secs = gap / 1000;
  if (B.restart && gap > 2500) {
    // Dead ball: it sits where play stopped, then is placed for the restart.
    const move = Math.min(700, gap * 0.3);
    const start = Math.max(A.t + Math.min(2500, gap * 0.4), B.t - move - 900);
    if (T < start) return { x: A.x, y: A.y, h: 0, A, B, dead: true };
    const u = clamp((T - start) / move, 0, 1);
    return { ...lerpP(A, B, ease(u)), h: 0, A, B, dead: true };
  }
  if (d > 8 && d / secs > 6.5) {
    // Kicked on (clearance, deflection, header): flies at ball speed, then waits.
    const v = clamp((d / secs) * 1.3, 14, 28);
    const dur = (d / v) * 1000;
    const u = clamp((T - A.t) / dur, 0, 1);
    const hMax = d > 22 ? Math.min(8, d / 5) : 0;
    return { ...lerpP(A, B, 1 - (1 - u) ** 1.6), h: hMax * 4 * u * (1 - u), A, B, flight: u < 1 };
  }
  // Dribbled or rolled: moves continuously at a running pace.
  const v = clamp(d / secs, 1.5, 7);
  const dur = (d / v) * 1000;
  const start = B.t - dur;
  if (T < start) return { x: A.x, y: A.y, h: 0, A, B };
  return { ...lerpP(A, B, clamp((T - start) / dur, 0, 1)), h: 0, A, B };
}

export function activeIds(teamId, T) {
  const team = teamOf(teamId);
  const ids = new Set(team.players.filter((p) => p.starter).map((p) => p.id));
  for (const s of S.subs) {
    if (s.t > T || !ids.has(s.off)) continue;
    ids.delete(s.off);
    ids.add(s.on);
  }
  for (const r of S.reds) if (r.t <= T) ids.delete(r.id);
  return [...ids];
}

export function cardsAt(id, T) {
  let y = 0, r = false;
  for (const c of S.cards) if (c.id === id && c.t <= T) { if (c.kind === 'yellow') y++; else r = true; }
  return { yellow: y, red: r || y >= 2 };
}

export function injuredAt(id, T) {
  return S.injuries.some((i) => i.id === id && T >= i.t && T <= i.end);
}

// Minutes a player has been on the pitch by time T (match clock based).
export function minutesPlayed(id, T) {
  const info = S.info.get(id);
  if (!info) return 0;
  const st = stateAt(T);
  const now = st.last?.c != null ? st.last.c / 60 : 0;
  const subOn = S.subs.find((s) => s.on === id && s.t <= T);
  const subOff = S.subs.find((s) => s.off === id && s.t <= T);
  const red = S.reds.find((r) => r.id === id && r.t <= T);
  if (!info.starter && !subOn) return 0;
  const minuteAt = (t) => { const p = S.plays[lastAt(S.plays, t)]; return p?.c != null ? p.c / 60 : 0; };
  const from = subOn ? minuteAt(subOn.t) : 0;
  const to = subOff ? minuteAt(subOff.t) : red ? minuteAt(red.t) : now;
  return Math.max(0, to - from);
}

// ---------------------------------------------------------------- ratings (estimated)
const RATING = {
  pass: [0.012, -0.018], cross: [0.04, -0.01], 'take-on': 0.07, tackle: 0.12, interception: 0.1, clear: 0.05,
  aerial: 0.03, save: 0.3, punch: 0.1, dispossessed: -0.07, offside: -0.03, 'ball-touch': -0.01,
  'shot-on-target': 0.15, 'shot-off-target': 0.04, 'shot-blocked': 0.03, 'assists-shot': 0.18, assist: 0.6,
  'yellow-card': -0.3, 'red-card': -1.6, 'second-yellow-card': -1.6, 'blocked-pass': 0.04,
};

let ratingCache = { key: '', map: new Map() };
export function ratingsAt(T) {
  const key = `${S.sig}:${Math.floor(T / 1000)}`;
  if (ratingCache.key === key) return ratingCache.map;
  const r = new Map();
  const add = (id, d) => { if (id && S.info.has(id)) r.set(id, (r.get(id) ?? 6.0) + d); };
  for (const team of [S.home, S.away]) for (const id of activeIds(team.id, T)) r.set(id, 6.0);
  for (const s of S.subs) if (s.t <= T) { if (!r.has(s.on)) r.set(s.on, 6.0); }
  const end = lastAt(S.plays, T);
  for (let k = 0; k <= end; k++) {
    const p = S.plays[k];
    const actor = p.pl[0]?.id;
    if (isGoal(p)) {
      const g = S.goals.find((x) => x.play === p);
      if (g && !g.og) add(actor, 1.1);
      if (g?.og) add(actor, -1.0);
      if (g) {
        for (const id of activeIds(g.team, p.t)) add(id, 0.08);
        for (const id of activeIds(otherTeam(g.team), p.t)) {
          const info = S.info.get(id);
          add(id, info.gk ? -0.35 : isDefender(info.pos) ? -0.25 : -0.05);
        }
      }
      continue;
    }
    if (p.ty === 'foul') {
      const fouler = p.pl.find((q) => q.r === 'fouler')?.id ?? actor;
      const fouled = p.pl.find((q) => q.r === 'fouled')?.id;
      add(fouler, -0.07);
      add(fouled, 0.04);
      continue;
    }
    const w = RATING[p.ty];
    if (w === undefined) continue;
    if (Array.isArray(w)) add(actor, p._ok ? w[0] : w[1]);
    else add(actor, w);
  }
  for (const [id, v] of r) r.set(id, clamp(v, 3, 10));
  ratingCache = { key, map: r };
  return r;
}

export const ratingColour = (v) => (v >= 7.5 ? '#3ddc84' : v >= 7 ? '#9be36b' : v >= 6.5 ? '#e8d65b' : v >= 6 ? '#f0a43a' : '#ef5a5a');

// Per-player match numbers up to T (for the player card and ratings table).
export function playerStatsAt(id, T) {
  const s = { touches: 0, passes: 0, passOk: 0, shots: 0, onTarget: 0, goals: 0, assists: 0, keyPasses: 0, tackles: 0, interceptions: 0, clearances: 0, fouls: 0, saves: 0, xg: 0 };
  const end = lastAt(S.plays, T);
  for (let k = 0; k <= end; k++) {
    const p = S.plays[k];
    if (p.pl[0]?.id !== id) continue;
    if (p.x !== null && !NO_ACTOR.has(p.ty)) s.touches++;
    if (p.ty === 'pass' || p.ty === 'cross') { s.passes++; if (p._ok) s.passOk++; }
    if (SHOT.test(p.ty)) { s.shots++; s.xg += p.xg || 0; if (p.ty === 'shot-on-target' || isGoal(p)) s.onTarget++; }
    if (isGoal(p) && !p.og) s.goals++;
    if (p.ty === 'assist') s.assists++;
    if (p.ty === 'assists-shot') s.keyPasses++;
    if (p.ty === 'tackle') s.tackles++;
    if (p.ty === 'interception') s.interceptions++;
    if (p.ty === 'clear') s.clearances++;
    if (p.ty === 'foul' && (p.pl.find((q) => q.r === 'fouler')?.id ?? p.pl[0]?.id) === id) s.fouls++;
    if (p.ty === 'save') s.saves++;
  }
  return s;
}

// Key incidents up to T, newest first, for the match events list.
export function eventsAt(T) {
  const out = [];
  for (const g of S.goals) if (g.t <= T) out.push({ t: g.t, kind: 'goal', team: g.team, min: g.ct, text: `${S.info.get(g.scorer)?.name || 'Goal'}${g.og ? ' (og)' : g.pen ? ' (pen)' : ''}${g.assist ? ` · assist ${S.info.get(g.assist)?.short || ''}` : ''}` });
  for (const c of S.cards) if (c.t <= T) out.push({ t: c.t, kind: c.kind, team: c.team, min: S.plays[lastAt(S.plays, c.t)]?.ct, text: S.info.get(c.id)?.name || '' });
  for (const s of S.subs) if (s.t <= T) out.push({ t: s.t, kind: 'sub', team: s.team, min: S.plays[lastAt(S.plays, s.t)]?.ct, text: `${S.info.get(s.on)?.short || ''} on, ${S.info.get(s.off)?.short || ''} off` });
  for (const v of S.var) if (v.t <= T) out.push({ t: v.t, kind: 'var', team: null, min: S.plays[lastAt(S.plays, v.t)]?.ct, text: v.text });
  return out.sort((a, b) => b.t - a.t);
}
