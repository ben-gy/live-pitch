// Live Pitch: playback clock, live timing, highlights, replays and input.

import { S, settings, setSetting, onSettings, $, clamp, lerp, lastAt, dist } from './state.js';
import { processRecord, stateAt, ballAt, absToTeam, teamOf } from './data.js';
import { targetsAt, stepPlayers } from './engine.js';
import { render, resize, toPitch } from './render.js';
import * as audio from './audio.js';
import * as ui from './ui.js';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const HL_MODES = new Set(['comprehensive', 'extended', 'key']);
const qs = new URLSearchParams(location.search);
S.event = qs.get('event');

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

// ---------------------------------------------------------------- live timing
// Live mode plays at real speed a fixed distance behind the wall clock, sized to
// how stale the feed's newest event is when we fetch it (it arrives in batches).
const ages = [];
function noteFeedAge() {
  const now = Date.now();
  ages.push({ at: now, age: now - S.latestT });
  while (ages.length && now - ages[0].at > 6 * 60000) ages.shift();
  const want = clamp(Math.max(...ages.map((a) => a.age)) + 8000, 15000, 10 * 60000);
  S.delay = S.delay ? (want > S.delay ? want : lerp(S.delay, want, 0.15)) : want;
}
const liveTarget = () => Math.min(Date.now() - (S.delay || 60000), S.latestT);
function liveRate() {
  const diff = liveTarget() - S.T;
  let r = Math.abs(diff) < 20000 ? clamp(1 + diff / 20000, 0.8, 1.2) : clamp(1 + diff / 15000, 0, 4);
  if (S.latestT - S.T < 1500) r = Math.min(r, 0.5);
  return r;
}

// ---------------------------------------------------------------- loading
let pollTimer = null;
async function loadRecord() {
  try {
    const rec = await api(`/api/record?event=${S.event}`);
    const sig = `${rec.plays.length}:${rec.plays[rec.plays.length - 1]?.id}:${rec.match.commentary.length}`;
    if (sig !== S.sig) {
      S.sig = sig;
      processRecord(rec);
      ui.onData();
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
  const today = await api('/api/scoreboard').catch(() => []);
  const live = today.filter((f) => f.state === 'in');
  const pick = live.find((f) => /chelsea/i.test(f.name)) || live[0];
  if (pick) return pick.id;
  const season = await api('/api/season').catch(() => []);
  const played = season.filter((f) => f.state === 'post');
  return played[played.length - 1]?.id || season.find((f) => f.state === 'pre')?.id || today[0]?.id || null;
}

// ---------------------------------------------------------------- playback helpers
function seek(T, mode = 'replay') {
  S.T = clamp(T, S.firstT, S.latestT);
  S.mode = mode;
  S.snap = true;
  S.replay = null;
  S.pendingReplay = null;
  ui.setReplayBadge(null);
  ui.hideGoal();
  ui.resetFeed();
  ui.renderSide(S.T, true);
}

function goLive() {
  if (S.match?.status?.state !== 'in') return;
  S.replay = null;
  S.pendingReplay = null;
  ui.setReplayBadge(null);
  S.mode = 'live';
  S.playing = true;
  S.T = Math.max(S.T, liveTarget() - 2000);
  S.snap = true;
  ui.resetFeed();
  $('btnPlay').textContent = '⏸';
}

let replayWallStart = 0;
function startReplay(from, to, label = '⟲ REPLAY') {
  S.replay = { t: Math.max(from, S.firstT), from, to, speed: settings.replaySpeed };
  S.snap = true;
  replayWallStart = performance.now();
  ui.setReplayBadge(label);
}
function endReplay() {
  if (S.mode === 'live') S.delay += performance.now() - replayWallStart;
  S.replay = null;
  S.snap = true;
  ui.setReplayBadge(null);
}

function nextHighlight() {
  const list = S.windows.extended.length ? S.windows.extended : S.windows.key;
  const next = list.find((w) => w.from > S.T + 1500);
  if (!next) return;
  if (S.mode === 'live' && next.from > liveTarget()) return;
  seek(next.from, S.mode === 'live' && next.from > liveTarget() - 30000 ? 'live' : 'replay');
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
    else if ((p.ty === 'shot-off-target' || p.ty === 'shot-on-target') && (p.xg || 0) >= 0.07) audio.ooh();
    else if (p.ty === 'save') audio.cheer();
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

function updateDim(viewT, st) {
  const mode = settings.highlights;
  const latest = () => {
    const list = (S.match?.commentary || []).filter((c) => c.t && c.t <= viewT).slice(-3).reverse();
    return list.map((c, i) => `<div style="opacity:${1 - i * 0.3}">${c.clock ? `<b>${c.clock}</b> ` : ''}${c.text}</div>`).join('');
  };
  if (mode === 'commentary') return ui.setDim(true, `<small>Commentary only</small>${latest()}`);
  if (S.mode === 'live' && !S.replay && HL_MODES.has(mode)) {
    const inside = S.windows[mode].some((w) => viewT >= w.from && viewT <= w.to);
    return ui.setDim(!inside, `<small>${mode[0].toUpperCase() + mode.slice(1)} highlights · waiting for the next chance</small>${latest()}`);
  }
  if (S.match?.status?.state === 'pre' && !S.plays.length) {
    const d = new Date(S.match.date || Date.now());
    return ui.setDim(true, `<small>Not started</small>Kick-off ${d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`);
  }
  ui.setDim(false);
}

// ---------------------------------------------------------------- frame loop
let lastFrame = performance.now();
let momentumStamp = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = Math.max(lastFrame, now);
  if (!S.home) return;
  if (!S.kf.length) { updateDim(S.T, null); return; }

  const prevT = S.T;
  let rate = 0;
  if (S.replay) {
    if (S.playing) S.replay.t += dt * 1000 * S.replay.speed;
    if (S.replay.t >= S.replay.to) endReplay();
  } else if (S.playing) {
    rate = S.mode === 'live' ? liveRate() : settings.speed;
    S.T = Math.min(S.T + dt * 1000 * rate, S.latestT);
    if (S.mode !== 'live' && HL_MODES.has(settings.highlights)) {
      const w = S.windows[settings.highlights];
      if (!w.some((x) => S.T >= x.from && S.T <= x.to)) {
        const next = w.find((x) => x.from > S.T);
        if (next) S.T = next.from;
      }
    }
    // Jump over long dead spells such as half-time.
    const i = lastAt(S.kf, S.T);
    const A = S.kf[i], B = S.kf[i + 1];
    if (A && B && B.t - A.t > 90000 && S.T > A.t + 8000 && S.T < B.t - 3000) S.T = B.t - 3000;
    if (Math.abs(S.T - prevT) > 4000) S.snap = true;
    else triggers(prevT, S.T);
    if (S.pendingReplay && S.T >= S.pendingReplay.at) {
      const r = S.pendingReplay;
      S.pendingReplay = null;
      startReplay(r.from, r.to);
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

  const mainSt = S.replay ? stateAt(S.T) : st;
  ui.renderTop(mainSt, S.T);
  ui.renderCommBar(viewT);
  ui.renderSide(S.T);
  updateBreak(mainSt);
  updateDim(viewT, st);
  if (now - momentumStamp > 1000) { momentumStamp = now; ui.renderMomentum(S.T); ui.buildMarkers(S.T); }

  const bt = absToTeam(st.poss, st.period, ball.x, ball.y);
  audio.crowd(clamp((bt.x - 55) / 35, 0, 1), S.playing);

  const scrub = $('scrub');
  if (document.activeElement !== scrub && S.latestT > S.firstT) {
    scrub.value = Math.round(((S.T - S.firstT) / (S.latestT - S.firstT)) * 1000);
  }
}

// ---------------------------------------------------------------- input
function setSpeedIndex(i) {
  const v = SPEEDS[clamp(i, 0, SPEEDS.length - 1)];
  setSetting('speed', v);
  $('speed').value = SPEEDS.indexOf(v);
  $('speedVal').textContent = `${v}×`;
}

function togglePlay() {
  S.playing = !S.playing;
  if (!S.playing && S.mode === 'live') S.mode = 'replay';
  $('btnPlay').textContent = S.playing ? '⏸' : '▶';
}

function wireControls() {
  $('btnStart').onclick = () => seek(S.firstT);
  $('btnBack').onclick = () => seek(S.T - 30000);
  $('btnFwd').onclick = () => (S.match?.status?.state === 'in' && S.T + 30000 >= liveTarget() ? goLive() : seek(S.T + 30000, S.mode === 'live' ? 'live' : 'replay'));
  $('btnPlay').onclick = togglePlay;
  $('btnReplay').onclick = () => startReplay(S.T - 12000, S.T, '⟲ INSTANT REPLAY');
  $('btnNext').onclick = nextHighlight;
  $('btnResult').onclick = skipToResult;
  $('btnLive').onclick = goLive;
  $('markers').addEventListener('click', (e) => {
    const mk = e.target.closest('[data-t]');
    if (mk) seek(Number(mk.dataset.t));
  });
  $('speed').value = SPEEDS.indexOf(settings.speed) >= 0 ? SPEEDS.indexOf(settings.speed) : 2;
  $('speedVal').textContent = `${settings.speed}×`;
  $('speed').oninput = (e) => {
    setSpeedIndex(Number(e.target.value));
    if (S.mode === 'live') S.mode = 'replay';
  };
  $('hlMode').value = settings.highlights;
  $('hlMode').onchange = (e) => setSetting('highlights', e.target.value);
  $('scrub').oninput = (e) => {
    const v = Number(e.target.value);
    if (v >= 995 && S.match?.status?.state === 'in') return goLive();
    seek(S.firstT + (v / 1000) * (S.latestT - S.firstT));
  };
  $('btnSound').onclick = () => setSetting('sound', !settings.sound);
  $('btnSettings').onclick = () => $('settingsDrawer').classList.toggle('open');
  $('btnFixtures').onclick = openFixtures;
  for (const d of document.querySelectorAll('.drawer [data-close]')) d.onclick = () => d.closest('.drawer').classList.remove('open');
  $('tabs').onclick = (e) => { const t = e.target.closest('button')?.dataset.tab; if (t) { ui.setTab(t); if (t === 'scores') loadScores(); } };
  $('anKind').onchange = () => ui.renderSide(S.T, true);
  $('anTeam').onchange = () => ui.renderSide(S.T, true);

  const select = (id, x, y) => {
    S.selected = id;
    if (id) ui.showPlayerCard(id, S.T, x, y); else ui.hidePlayerCard();
    ui.renderSide(S.T, true);
  };
  $('pitch').addEventListener('click', (e) => {
    const p = toPitch(e.clientX, e.clientY);
    let best = null, bd = 3;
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
    if (e.target.closest('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') seek(S.T - 30000);
    else if (e.key === 'ArrowRight') $('btnFwd').click();
    else if (k === 'r') $('btnReplay').click();
    else if (k === 'n') nextHighlight();
    else if (k === 'e') skipToResult();
    else if (k === 'l') goLive();
    else if (k === 'f') openFixtures();
    else if (k === 'o') $('settingsDrawer').classList.toggle('open');
    else if (k === 's') setSetting('sound', !settings.sound);
    else if (k === 'c') setSetting('camera', settings.camera === 'follow' ? 'full' : 'follow');
    else if (['1', '2', '3', '4', '5'].includes(k)) setSetting('highlights', ['full', 'comprehensive', 'extended', 'key', 'commentary'][Number(k) - 1]);
    else if (k === 'escape') { ui.hidePlayerCard(); S.selected = null; for (const d of document.querySelectorAll('.drawer')) d.classList.remove('open'); }
  });
  // Browsers only allow sound after a click or key press.
  window.addEventListener('pointerdown', () => { if (settings.sound) audio.setSound(true, settings.volume); }, { once: true });

  onSettings((key) => {
    if (key === 'sound' || key === 'volume') audio.setSound(settings.sound, settings.volume);
    ui.syncSettingsUI();
    ui.renderSide(S.T, true);
  });
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe($('stage'));
}

async function openFixtures() {
  const drawer = $('fixturesDrawer');
  drawer.classList.add('open');
  try {
    const [list, capture] = await Promise.all([api('/api/season'), api('/api/capture').catch(() => null)]);
    ui.renderFixtures(list, capture);
    ui.scrollFixturesToToday();
  } catch (e) {
    $('fixturesBody').textContent = 'Could not load fixtures.';
  }
}

async function loadScores() {
  try {
    const [list, table] = await Promise.all([api('/api/scoreboard'), api('/api/table').catch(() => null)]);
    ui.renderScores(list, table);
  } catch { /* keep the last scores */ }
}

function skipToResult() {
  if (S.match?.status?.state === 'in') return goLive();
  seek(S.latestT);
}

// ---------------------------------------------------------------- boot
async function init() {
  resize();
  ui.buildSettings();
  ui.syncSettingsUI();
  wireControls();
  ui.setTab(settings.sidebarTab || 'stats');
  if (!S.event) S.event = await pickDefaultEvent();
  if (!S.event) { $('status').textContent = 'No Premier League match found.'; return; }
  const rec = await loadRecord();
  if (rec) {
    const state = rec.match.status.state;
    if (state === 'in' && S.plays.length) { S.mode = 'live'; S.T = liveTarget(); }
    else { S.mode = 'replay'; S.T = S.firstT; }
    S.snap = true;
  }
  loadScores();
  setInterval(loadScores, 30000);
  audio.setSound(false);
  requestAnimationFrame(frame);
}

// Debug hook for stepping the view by hand (e.g. from devtools).
window.__lp = { S, frame, seek, startReplay, goLive, settings };

init();
