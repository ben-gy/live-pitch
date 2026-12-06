// Live Pitch: playback clock, live timing, highlights, replays, skips, alerts and input.

import { S, settings, setSetting, onSettings, $, clamp, lerp, lastAt, dist, esc } from './state.js';
import { processRecord, stateAt, ballAt, absToTeam, teamOf } from './data.js';
import { targetsAt, stepPlayers } from './engine.js';
import { render, resize, toPitch, view } from './render.js';
import { createSelect } from './select.js';
import * as audio from './audio.js';
import * as ui from './ui.js';
import * as source from './source.js';
import * as fixtures from './fixtures.js';
import * as highlights from './highlights.js';
import { buildMyHighlights } from './data.js';
import * as scrubber from './scrubber.js';
import { mountJog, attachWheel } from './jog.js';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const HL_MODES = new Set(['custom', 'comprehensive', 'extended', 'key']);
const HL_LABEL = { full: 'Full match', custom: 'My highlights', comprehensive: 'Comprehensive', extended: 'Extended highlights', key: 'Key highlights', commentary: 'Commentary only' };
const qs = new URLSearchParams(location.search);
S.event = qs.get('event');

// ---------------------------------------------------------------- live timing
// Live mode plays at real speed a set distance behind the real match. Normally
// that distance is sized to how stale ESPN's newest event is when it arrives
// (it comes in batches), so play never runs dry. "Latest" (S.edge) instead sits
// as close to the newest event as possible and waits for each batch.
const ages = [];
function noteFeedAge() {
  const now = Date.now();
  ages.push({ at: now, age: now - S.latestT });
  while (ages.length && now - ages[0].at > 6 * 60000) ages.shift();
  const want = clamp(Math.max(...ages.map((a) => a.age)) + 8000, 15000, 10 * 60000);
  S.delay = S.delay ? (want > S.delay ? want : lerp(S.delay, want, 0.15)) : want;
}
const liveTarget = () => Math.min(Date.now() - (S.edge ? S.edgeDelay : S.delay || 60000), S.latestT);
function liveRate() {
  const diff = liveTarget() - S.T;
  let r = Math.abs(diff) < 20000 ? clamp(1 + diff / 20000, 0.8, 1.2) : clamp(1 + diff / 15000, 0, 4);
  if (S.latestT - S.T < 1500) r = Math.min(r, S.edge ? 0 : 0.5);
  return r;
}
const isLiveMatch = () => S.match?.status?.state === 'in';

// ---------------------------------------------------------------- loading
let pollTimer = null;
async function loadRecord() {
  try {
    const rec = await source.record(S.event);
    const sig = `${rec.plays.length}:${rec.plays[rec.plays.length - 1]?.id}:${rec.match.commentary.length}`;
    if (sig !== S.sig) {
      S.sig = sig;
      processRecord(rec);
      ui.onData();
      highlights.renderHighlights();
      alertsForThisMatch();
    } else {
      S.match = rec.match;
    }
    S.error = null;
    const state = rec.match.status.state;
    if (state === 'in' && rec.match.status.name !== 'STATUS_HALFTIME') noteFeedAge();
    clearTimeout(pollTimer);
    if (state === 'in') pollTimer = setTimeout(loadRecord, 10000);
    else if (state === 'pre' || !rec.final) pollTimer = setTimeout(loadRecord, 60000);
    return rec;
  } catch (e) {
    console.error(e);
    S.error = 'Match feed unavailable, retrying';
    clearTimeout(pollTimer);
    pollTimer = setTimeout(loadRecord, 15000);
    return null;
  }
}

async function pickDefaultEvent() {
  const today = await source.scoreboard().catch(() => []);
  const live = today.filter((f) => f.state === 'in');
  const pick = live.find((f) => /chelsea/i.test(f.name)) || live[0];
  if (pick) return pick.id;
  const season = await source.season().catch(() => []);
  const played = season.filter((f) => f.state === 'post');
  return played[played.length - 1]?.id || season.find((f) => f.state === 'pre')?.id || today[0]?.id || null;
}

// ---------------------------------------------------------------- playback helpers
function seek(T, mode = 'replay') {
  S.T = clamp(T, S.firstT, S.latestT);
  S.mode = mode;
  reelEnded = false;
  S.hlHoldUntil = 0;
  if (mode !== 'live') S.edge = false;
  S.snap = true;
  S.replay = null;
  S.pendingReplay = null;
  ui.setReplayBadge(null);
  ui.hideGoal();
  ui.resetFeed();
  ui.renderSide(S.T, true);
}

function setPlaying(on) {
  S.playing = on;
  ui.setIcon($('btnPlay').querySelector('[data-icon]'), on ? 'pause' : 'play');
  $('btnPlay').setAttribute('aria-label', on ? 'Pause' : 'Play');
}

// Back to the live match at the comfortable distance.
function goLive() {
  if (!isLiveMatch()) return;
  S.replay = null;
  S.pendingReplay = null;
  ui.setReplayBadge(null);
  S.mode = 'live';
  S.edge = false;
  setPlaying(true);
  S.T = Math.max(S.T, liveTarget() - 2000);
  S.snap = true;
  ui.resetFeed();
}

// Jump to the newest action ESPN has sent and stay as close to it as possible.
function skipToLatest() {
  if (!isLiveMatch()) return seek(S.latestT);
  S.replay = null;
  S.pendingReplay = null;
  ui.setReplayBadge(null);
  S.mode = 'live';
  S.edge = true;
  S.edgeDelay = Math.max(4000, Date.now() - S.latestT + 2500);
  setPlaying(true);
  S.T = Date.now() - S.edgeDelay;
  S.snap = true;
  ui.resetFeed();
  ui.renderSide(S.T, true);
}

// ---------------------------------------------------------------- my highlights
function openDrawerById(id) { $(id).classList.add('open'); $('scrim').classList.add('show'); }
function closeAllDrawers() { for (const d of document.querySelectorAll('.drawer')) d.classList.remove('open'); $('scrim').classList.remove('show'); }
function openMyHighlights() { highlights.renderHighlights(); openDrawerById('hlDrawer'); }

// Plays the "My highlights" reel from its first moment.
function playMyHighlights() {
  buildMyHighlights();
  const w = S.windows.custom || [];
  if (!w.length) {
    ui.toast({ title: 'No highlights yet', body: `Nothing you chose (${highlights.summary()}) has happened in this match.`, icon: 'reel' });
    return openMyHighlights();
  }
  if (settings.highlights !== 'custom') setSetting('highlights', 'custom');
  closeAllDrawers();
  seek(w[0].from, 'replay');
  setPlaying(true);
  ui.toast({ title: 'My highlights', body: `${S.myMoments.length} moments · ${highlights.summary()}`, icon: 'reel', ms: 3500 });
}

// Plays from one chosen moment, then carries on through the rest of the reel.
function jumpToMoment(m) {
  if (!m) return;
  if (settings.highlights !== 'custom') setSetting('highlights', 'custom');
  closeAllDrawers();
  seek(m.t - settings.hlBefore * 1000, 'replay');
  setPlaying(true);
}

let reelEnded = false;
function endOfHighlights() {
  setPlaying(false);
  if (reelEnded) return;
  reelEnded = true;
  ui.toast({
    title: 'End of highlights',
    body: 'Tap to watch the full match instead.',
    icon: 'reel',
    ms: 8000,
    onClick: () => { setSetting('highlights', 'full'); seek(S.firstT); setPlaying(true); },
  });
}

let replayWallStart = 0;
function startReplay(from, to, label = 'Replay') {
  S.replay = { t: Math.max(from, S.firstT), from, to, speed: settings.replaySpeed, label };
  S.snap = true;
  replayWallStart = performance.now();
  ui.setReplayBadge(label);
}
function endReplay() {
  if (S.mode === 'live' && !S.edge) S.delay += performance.now() - replayWallStart;
  S.replay = null;
  S.snap = true;
  ui.setReplayBadge(null);
}

function nextHighlight() {
  const list = S.windows.extended.length ? S.windows.extended : S.windows.key;
  const next = list.find((w) => w.from > S.T + 1500);
  if (!next) return false;
  if (S.mode === 'live' && next.from > liveTarget()) return false;
  seek(next.from, S.mode === 'live' ? 'live' : 'replay');
  return true;
}

// What "Skip" does right now: end a replay, skip a celebration or a stoppage to
// the restart, skip half-time, catch up to the newest live action, or move on to
// the next highlight.
function skipContext() {
  if (S.replay) return { label: 'Skip replay', pill: true, act: endReplay };
  const i = lastAt(S.kf, S.T);
  const A = S.kf[i], B = S.kf[i + 1];
  const st = stateAt(S.T);
  const inLive = S.mode === 'live';
  const restartAt = B ? B.t - 1500 : null;
  const canReach = (t) => !inLive || t <= liveTarget() + 1000;
  if (st.last?.ty === 'halftime' && B && canReach(restartAt)) return { label: 'Skip half-time', pill: true, act: () => seek(restartAt, S.mode) };
  const recentGoal = S.goals.find((g) => S.T >= g.t && S.T - g.t < 90000 && (!B || B.t > S.T));
  if ((recentGoal || S.pendingReplay) && B && B.t - S.T > 4000 && canReach(restartAt)) {
    return { label: 'Skip to kick-off', pill: true, act: () => { S.pendingReplay = null; seek(restartAt, S.mode); } };
  }
  if (A && B && B.t - S.T > 6000 && (B.restart || B.t - A.t > 9000) && canReach(restartAt)) {
    return { label: 'Skip to restart', pill: B.t - S.T > 9000, act: () => seek(restartAt, S.mode) };
  }
  if (inLive && !S.edge && S.latestT - S.T > 10000) return { label: 'Skip to latest', pill: false, act: skipToLatest };
  return { label: 'Next highlight', pill: false, act: () => nextHighlight() };
}

function doSkip() {
  const ctx = skipContext();
  ctx.act();
}

// Fire sounds and overlays for events the main clock has just passed.
function triggers(a, b) {
  if (b <= a || b - a > 6000) return;
  for (const g of S.goals) {
    if (g.t > a && g.t <= b) {
      ui.showGoal(g);
      audio.roar();
      if (settings.goalReplays) S.pendingReplay = { at: g.t + 6500, from: g.t - 13000, to: g.t + 1300 };
    }
  }
  const i0 = lastAt(S.plays, a), i1 = lastAt(S.plays, b);
  for (let k = i0 + 1; k <= i1; k++) {
    const p = S.plays[k];
    if (p.ty === 'foul' || p.ty === 'offside') audio.whistle('short');
    else if (p.ty === 'halftime') audio.whistle('half');
    else if (p.ty === 'end-regular-time') audio.whistle('full');
    else if ((p.ty === 'shot-off-target' || p.ty === 'shot-on-target' || p.ty === 'shot-blocked') && (p.xg || 0) >= 0.06) audio.ooh();
    else if (p.ty === 'save') audio.applause(0.6, 2);
    if (k > 0 && p.p && S.plays[k - 1].p !== p.p) audio.whistle('start');
  }
  for (const s of S.subs) if (s.t > a && s.t <= b) ui.showSub(s);
  for (const v of S.var) if (v.t > a && v.t <= b) ui.showVar(v);
}

let breakShown = '';
function updateBreak(st) {
  const kind = st.last?.ty === 'halftime' ? 'HT' : st.last?.ty === 'end-regular-time' || st.last?.ty === 'full-time' ? 'FT' : '';
  if (kind === breakShown) return;
  breakShown = kind;
  if (kind) ui.showBreak(kind, S.T); else ui.hideBreak();
}

function updateDim(viewT) {
  const mode = settings.highlights;
  const latest = () => {
    const list = (S.match?.commentary || []).filter((c) => c.t && c.t <= viewT).slice(-3).reverse();
    return list.map((c, i) => `<div style="opacity:${1 - i * 0.3}">${c.clock ? `<b>${esc(c.clock)}</b> ` : ''}${esc(c.text)}</div>`).join('');
  };
  if (mode === 'commentary') return ui.setDim(true, `<small>Commentary only</small>${latest()}`);
  if (S.mode === 'live' && !S.replay && HL_MODES.has(mode)) {
    const inside = S.windows[mode].some((w) => viewT >= w.from && viewT <= w.to);
    return ui.setDim(!inside, `<small>${mode[0].toUpperCase() + mode.slice(1)} highlights · waiting for the next chance</small>${latest()}`);
  }
  if (S.match?.status?.state === 'pre' && !S.plays.length) {
    const d = new Date(S.match.date || Date.now());
    return ui.setDim(true, `<small>Not started</small>Kick-off ${esc(d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}`);
  }
  ui.setDim(false);
}

// ---------------------------------------------------------------- alerts
// Goal alerts: an in-page toast, plus a system notification when the page is in
// the background (or for other games). Goals in this match are only announced
// early when you can't see the page, so the pitch doesn't get spoiled.
const seenThisMatch = new Set();
let alertsPrimed = false;
function notify(title, body, tag) {
  if (!settings.alerts || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, tag, icon: 'favicon.svg' }); } catch { /* some browsers only allow it from a service worker */ }
}
function alertsForThisMatch() {
  const items = [
    ...S.goals.map((g) => ({ id: `g${g.play.id}`, t: g.t, title: `Goal: ${teamOf(g.team).short}`, body: `${S.home.short} ${g.score[0]}–${g.score[1]} ${S.away.short} · ${S.info.get(g.scorer)?.name || ''} ${g.ct}`, colour: teamOf(g.team).kitColor })),
    ...S.cards.filter((c) => c.kind === 'red').map((c) => ({ id: `r${c.t}${c.id}`, t: c.t, title: `Red card: ${teamOf(c.team).short}`, body: S.info.get(c.id)?.name || '', colour: '#e5383b' })),
  ];
  const ft = S.plays.find((p) => p.ty === 'end-regular-time');
  if (ft) items.push({ id: 'ft', t: ft.t, title: 'Full time', body: `${S.home.short} ${ft._score[0]}–${ft._score[1]} ${S.away.short}`, colour: '#8fa197' });
  for (const it of items) {
    if (seenThisMatch.has(it.id)) continue;
    seenThisMatch.add(it.id);
    if (!alertsPrimed || !isLiveMatch()) continue;
    if (document.hidden) notify(it.title, it.body, it.id);
  }
  alertsPrimed = true;
}

const lastScores = new Map();
function alertsForOtherGames(list) {
  for (const f of list) {
    const key = `${f.home?.score ?? 0}-${f.away?.score ?? 0}`;
    const prev = lastScores.get(f.id);
    lastScores.set(f.id, key);
    if (!prev || prev === key || f.id === S.event || !settings.alerts || f.state === 'pre') continue;
    const [ph, pa] = prev.split('-').map(Number);
    const h = Number(f.home?.score ?? 0), a = Number(f.away?.score ?? 0);
    if (h + a <= ph + pa) continue;
    const scorer = h > ph ? f.home : f.away;
    const title = `Goal: ${scorer?.short || ''}`;
    const body = `${f.home?.short} ${h}–${a} ${f.away?.short}${f.detail ? ` · ${f.detail}` : ''}`;
    ui.toast({ title, body, colour: scorer?.color ? `#${scorer.color}` : '#5fd38d', onClick: () => { location.search = `?event=${f.id}`; } });
    notify(title, body, `o${f.id}${key}`);
  }
}

async function toggleAlerts() {
  const on = !settings.alerts;
  if (on && 'Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch { /* ignore */ }
  }
  setSetting('alerts', on);
  const sys = 'Notification' in window && Notification.permission === 'granted';
  ui.toast({
    title: on ? 'Goal alerts on' : 'Goal alerts off',
    body: on ? (sys ? 'You\'ll get a notification for goals, red cards and full time, here and in other live games.' : 'Alerts show on this page. Allow notifications in your browser to get them in the background too.') : '',
    icon: on ? 'bellOn' : 'bell',
    ms: 4500,
  });
}

// ---------------------------------------------------------------- frame loop
let lastFrame = performance.now();
let slowStamp = 0;
let skipLabel = '';

function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = Math.max(lastFrame, now);
  if (!S.home) return;
  if (!S.kf.length) { updateDim(S.T); return; }

  const prevT = S.T;
  let rate = 0;
  if (S.replay) {
    if (S.playing) S.replay.t += dt * 1000 * S.replay.speed;
    if (S.replay.t >= S.replay.to) endReplay();
  } else if (S.playing) {
    rate = S.mode === 'live' ? liveRate() : settings.speed;
    S.T = Math.min(S.T + dt * 1000 * rate, S.latestT);
    // After a manual scrub into a gap between highlights, play on from there
    // until the next highlight starts, then the reel resumes skipping.
    if (S.hlHoldUntil && S.T >= S.hlHoldUntil) S.hlHoldUntil = 0;
    if (S.mode !== 'live' && HL_MODES.has(settings.highlights) && !S.hlHoldUntil) {
      const w = S.windows[settings.highlights] || [];
      if (!w.some((x) => S.T >= x.from && S.T <= x.to)) {
        const next = w.find((x) => x.from > S.T);
        if (next) S.T = next.from;
        else if (w.length && S.T > w[w.length - 1].to) endOfHighlights();
      }
    }
    // Jump over long dead spells such as half-time when watching back.
    const i = lastAt(S.kf, S.T);
    const A = S.kf[i], B = S.kf[i + 1];
    if (S.mode !== 'live' && A && B && B.t - A.t > 90000 && S.T > A.t + 8000 && S.T < B.t - 3000) S.T = B.t - 3000;
    if (Math.abs(S.T - prevT) > 4000) S.snap = true;
    else triggers(prevT, S.T);
    if (S.pendingReplay && S.T >= S.pendingReplay.at) {
      const r = S.pendingReplay;
      S.pendingReplay = null;
      startReplay(r.from, r.to, 'Goal replay');
    }
  }

  const snap = S.snap;
  S.snap = false;
  const viewT = S.replay ? S.replay.t : S.T;
  const st = stateAt(viewT);
  const ball = ballAt(viewT);
  const targets = targetsAt(viewT, ball, st);
  const dtSim = S.replay ? (S.playing ? dt * S.replay.speed : 0) : dt * rate;
  stepPlayers(targets, dtSim, snap, viewT);

  let carrier = null, best = 2.6;
  if (!ball.flight) {
    for (const [id, d] of S.disp) {
      if (S.info.get(id)?.team !== st.poss) continue;
      const dd = dist(d, ball);
      if (dd < best) { best = dd; carrier = id; }
    }
  }
  render({ T: viewT, ball, st, carrier, dt, snap });
  ui.placeOverlays(view.ballSY / view.H);

  const mainSt = S.replay ? stateAt(S.T) : st;
  ui.renderTop(mainSt, S.T, viewT);
  ui.renderCommBar(viewT);
  ui.renderSide(S.T);
  updateBreak(mainSt);
  updateDim(viewT);

  if (now - slowStamp > 250) {
    slowStamp = now;
    const ctx = skipContext();
    if (ctx.label !== skipLabel) { skipLabel = ctx.label; $('skipLabel').textContent = ctx.label; }
    ui.setSkipPill(ctx.pill ? ctx.label : null);
    $('btnLive').classList.toggle('attn', isLiveMatch() && S.latestT - S.T > 20000 && !S.edge);
  }
  if (now - (frame.mStamp || 0) > 1000) { frame.mStamp = now; ui.renderMomentum(S.T); ui.buildMarkers(S.T); }

  const bt = absToTeam(st.poss, st.period, ball.x, ball.y);
  audio.crowd(ball.dead ? 0 : clamp((bt.x - 55) / 35, 0, 1), S.playing && !ball.dead);

  scrubber.render(S.T);
}

// ---------------------------------------------------------------- scrubbing
// While scrubbing, play pauses and only the pitch, clock and timeline update;
// the side panels, commentary feed and highlight logic catch up on release.
let scrubState = null;
let keyScrubIdle = null;
function scrubBegin() {
  if (scrubState) return;
  scrubState = { wasPlaying: S.playing, wasLive: S.mode === 'live' };
  S.scrubbing = true;
  S.playing = false;
  ui.hideGoal();
  ui.hidePlayerCard();
}
function scrubTo(T) {
  if (!scrubState) scrubBegin();
  S.T = clamp(T, S.firstT, S.latestT);
  if (S.mode === 'live') { S.mode = 'replay'; S.edge = false; }
  S.snap = true;
  if (S.replay) { S.replay = null; ui.setReplayBadge(null); }
  S.pendingReplay = null;
}
function scrubEnd() {
  if (!scrubState) return;
  const st = scrubState;
  scrubState = null;
  S.scrubbing = false;
  // Let go at (or past) the live edge and you're back watching live.
  if (isLiveMatch() && S.T >= liveTarget() - 1500) { goLive(); return; }
  seek(S.T, 'replay');
  setPlaying(st.wasPlaying);
  if (HL_MODES.has(settings.highlights)) {
    const w = S.windows[settings.highlights] || [];
    const inside = w.some((x) => S.T >= x.from && S.T <= x.to);
    S.hlHoldUntil = inside ? 0 : (w.find((x) => x.from > S.T)?.from ?? Infinity);
  }
}
// Keyboard steps: nudge now, settle once the keys stop.
function keyScrub(ms) {
  scrubTo(S.T + ms);
  clearTimeout(keyScrubIdle);
  keyScrubIdle = setTimeout(scrubEnd, 350);
}

// ---------------------------------------------------------------- input
function togglePlay() {
  setPlaying(!S.playing);
  if (!S.playing && S.mode === 'live') { S.mode = 'replay'; S.edge = false; }
}

function wireControls() {
  $('btnStart').onclick = () => seek(S.firstT);
  $('btnBack').onclick = () => seek(S.T - 30000);
  $('btnFwd').onclick = () => (isLiveMatch() && S.T + 30000 >= liveTarget() ? skipToLatest() : seek(S.T + 30000, S.mode === 'live' ? 'live' : 'replay'));
  $('btnPlay').onclick = togglePlay;
  $('btnReplay').onclick = () => startReplay(S.T - 12000, S.T, 'Instant replay');
  $('btnSkip').onclick = doSkip;
  $('skipPill').onclick = doSkip;
  $('btnLive').onclick = skipToLatest;

  const speed = createSelect({
    label: 'Speed', compact: true,
    options: SPEEDS.map((v) => ({ value: v, label: `${v}×`, hint: v === 1 ? 'Real time' : '' })),
    value: settings.speed,
    onChange: (v) => { setSetting('speed', v); if (S.mode === 'live') { S.mode = 'replay'; S.edge = false; } },
  });
  $('speedSel').replaceWith(speed.root);
  const hlOptions = () => [
    { value: 'full', label: 'Full match', short: 'Full' },
    { value: 'custom', label: 'My highlights', short: 'Mine', hint: highlights.summary() },
    { value: 'comprehensive', label: 'Comprehensive', short: 'Comp.', hint: 'Every attack into the box' },
    { value: 'extended', label: 'Extended', short: 'Extended', hint: 'Chances, set pieces, cards, subs' },
    { value: 'key', label: 'Key', short: 'Key', hint: 'Goals and big chances' },
    { value: 'commentary', label: 'Commentary only', short: 'Text' },
    { value: '__edit', label: 'Choose my highlights', hint: 'Pick what counts' },
  ];
  const hl = createSelect({
    label: 'Highlights', compact: true,
    options: hlOptions(),
    value: settings.highlights,
    onChange: (v) => {
      if (v === '__edit') { hl.value = settings.highlights; return openMyHighlights(); }
      setSetting('highlights', v);
      if (v === 'custom' && S.mode !== 'live') playMyHighlights();
    },
  });
  $('hlSel').replaceWith(hl.root);
  onSettings((key) => {
    if (key === 'highlights' && hl.value !== settings.highlights) hl.value = settings.highlights;
    if (key === 'speed' && speed.value !== settings.speed) speed.value = settings.speed;
    if (key === 'myHighlights') hl.setOptions(hlOptions(), settings.highlights);
  });
  $('btnMyHl').onclick = openMyHighlights;

  scrubber.mount($('timeline'), { begin: scrubBegin, scrub: scrubTo, end: scrubEnd });
  mountJog($('jog'), { begin: scrubBegin, nudge: (ms) => scrubTo(S.T + ms), end: scrubEnd });
  attachWheel($('jog'));
  attachWheel($('timeline'));
  $('btnSound').onclick = () => setSetting('sound', !settings.sound);
  $('btnAlerts').onclick = toggleAlerts;
  const openDrawer = openDrawerById;
  const closeDrawers = closeAllDrawers;
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open="hlDrawer"]')) { closeAllDrawers(); openMyHighlights(); } });
  $('btnSettings').onclick = () => openDrawer('settingsDrawer');
  $('btnFixtures').onclick = () => { openDrawer('fixturesDrawer'); openFixtures(); };
  $('scrim').onclick = closeDrawers;
  for (const d of document.querySelectorAll('.drawer [data-close]')) d.onclick = closeDrawers;
  $('tabs').onclick = (e) => { const t = e.target.closest('button')?.dataset.tab; if (t) { ui.setTab(t); if (t === 'scores') loadScores(); } };

  const select = (id, x, y) => {
    S.selected = id;
    if (id) ui.showPlayerCard(id, S.T, x, y); else ui.hidePlayerCard();
    ui.renderSide(S.T, true);
  };
  $('pitch').addEventListener('click', (e) => {
    const p = toPitch(e.clientX, e.clientY);
    let best = null, bd = 3.2;
    for (const [id, d] of S.disp) { const dd = dist(d, p); if (dd < bd) { bd = dd; best = id; } }
    if ((e.ctrlKey || e.altKey || e.metaKey) && best) {
      // Keep this player's name showing, as Football Manager does with Ctrl/Alt-click.
      if (S.pinned.has(best)) S.pinned.delete(best); else S.pinned.add(best);
      return;
    }
    select(best, e.clientX, e.clientY);
  });
  document.querySelector('.side').addEventListener('click', (e) => {
    const row = e.target.closest('[data-player]');
    if (row) { const r = $('stage').getBoundingClientRect(); select(row.dataset.player, r.left + 20, r.top + 20); }
    const fx = e.target.closest('[data-event]');
    if (fx) location.search = `?event=${fx.dataset.event}`;
  });
  $('fixturesBody').addEventListener('click', (e) => {
    const fx = e.target.closest('[data-event]');
    if (fx) location.search = `?event=${fx.dataset.event}`;
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, .dd')) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); keyScrub(e.shiftKey ? -30000 : -5000); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); keyScrub(e.shiftKey ? 30000 : 5000); }
    else if (k === ',') keyScrub(-1000);
    else if (k === '.') keyScrub(1000);
    else if (k === 'r') $('btnReplay').click();
    else if (k === 'k') doSkip();
    else if (k === 'n') nextHighlight();
    else if (k === 'e') (isLiveMatch() ? skipToLatest() : seek(S.latestT));
    else if (k === 'l') skipToLatest();
    else if (k === 'f') $('btnFixtures').click();
    else if (k === 'o') $('btnSettings').click();
    else if (k === 's') setSetting('sound', !settings.sound);
    else if (k === 'c') setSetting('camera', settings.camera === 'follow' ? 'full' : 'follow');
    else if (['1', '2', '3', '4', '5', '6'].includes(k)) setSetting('highlights', ['full', 'custom', 'comprehensive', 'extended', 'key', 'commentary'][Number(k) - 1]);
    else if (k === 'h') (settings.highlights === 'custom' ? setSetting('highlights', 'full') : playMyHighlights());
    else if (k === 'escape') { ui.hidePlayerCard(); S.selected = null; closeDrawers(); }
  });
  // Browsers only allow sound after a tap or key press, so a saved "on" starts at the first one.
  window.addEventListener('pointerdown', () => { if (settings.sound) audio.setSound(true, settings.volume); }, { once: true });

  onSettings((key) => {
    if (key === 'myHighlights' || key === 'hlBefore' || key === 'hlAfter') {
      highlights.renderHighlights();
      ui.buildMarkers(S.T, true);
    }
    if (key === 'highlights') ui.buildMarkers(S.T, true);
    if (key === 'sound' || key === 'volume') {
      audio.setSound(settings.sound, settings.volume);
      if (key === 'sound' && settings.sound) audio.hello();
      if (key === 'sound') ui.toast({ title: settings.sound ? 'Sound on' : 'Sound off', body: settings.sound ? 'Crowd, whistles and goal roars. On iPhone, check the volume buttons.' : '', icon: settings.sound ? 'soundOn' : 'soundOff', ms: 3500 });
    }
    ui.syncSettingsUI();
    ui.renderSide(S.T, true);
  });
  window.addEventListener('resize', () => { resize(); S.snap = true; });
  new ResizeObserver(() => resize()).observe($('stage'));
  // Sticky headers below the top bar sit exactly under it, whatever its height.
  const topbar = document.querySelector('.topbar');
  new ResizeObserver(() => document.documentElement.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`)).observe(topbar);
}

let fixturesOpened = false;
async function openFixtures() {
  fixtures.mount($('fxFilters'), (shown, total, label) => { ui.renderFixtures(shown, total, label); ui.scrollFixturesToToday(); });
  try {
    fixtures.setFixtures(await source.season());
    if (!fixturesOpened) ui.scrollFixturesToToday();
    fixturesOpened = true;
  } catch (e) {
    $('fixturesBody').textContent = 'Could not load fixtures.';
  }
}

async function loadScores() {
  try {
    const [list, table] = await Promise.all([source.scoreboard(), source.table().catch(() => null)]);
    alertsForOtherGames(list);
    ui.renderScores(list, table);
  } catch { /* keep the last scores */ }
}

// ---------------------------------------------------------------- boot
async function init() {
  resize();
  ui.initUI();
  ui.buildSettings();
  ui.syncSettingsUI();
  wireControls();
  ui.setTab(settings.sidebarTab || 'stats');
  highlights.initHighlights({ play: playMyHighlights, jump: jumpToMoment });
  highlights.renderHighlights();
  if (!S.event) S.event = await pickDefaultEvent();
  if (!S.event) { $('status').textContent = 'No Premier League match found.'; return; }
  const rec = await loadRecord();
  if (rec) {
    if (isLiveMatch() && S.plays.length) { S.mode = 'live'; S.T = liveTarget(); }
    else { S.mode = 'replay'; S.T = S.firstT; }
    S.snap = true;
  }
  loadScores();
  setInterval(loadScores, 30000);
  requestAnimationFrame(frame);
}

// Debug hook for stepping the view by hand (e.g. from devtools).
window.__lp = { S, frame, seek, startReplay, goLive, skipToLatest, doSkip, skipContext, settings };

init();
