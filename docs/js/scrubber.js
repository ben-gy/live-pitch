// The match timeline: both halves end to end, tap to jump, drag to scrub.
// While dragging, moving the finger (or pointer) away from the bar slows the
// scrub (full, half, quarter, fine), so big jumps and exact moments both work.
// Goals and cards are magnetic, and a bubble shows where you are.

import { S, settings, esc, clamp } from './state.js';
import { timeline, matchClock, stateAt, teamOf } from './data.js';
import { icons } from './icons.js';

let bar, segLayer, bandLayer, markLayer, head, bubble;
let api = { begin() {}, scrub() {}, end() {} };
let drag = null;
let builtKey = '';
let lastHead = -1;

const SPEEDS = [[50, 1, 'Full speed'], [110, 0.5, 'Half speed'], [170, 0.25, 'Quarter speed'], [Infinity, 0.08, 'Fine']];
const speedFor = (dy) => SPEEDS.find(([lim]) => dy < lim);

export function mount(el, handlers) {
  api = handlers;
  el.innerHTML = `<div class="tl-bar" role="slider" tabindex="0" aria-label="Match timeline. Drag, and move away from the bar to scrub more slowly.">
      <div class="tl-segs"></div><div class="tl-bands"></div><div class="tl-marks"></div>
      <div class="tl-head"><i></i></div>
    </div>
    <div class="tl-bubble" hidden></div>`;
  bar = el.querySelector('.tl-bar');
  segLayer = el.querySelector('.tl-segs');
  bandLayer = el.querySelector('.tl-bands');
  markLayer = el.querySelector('.tl-marks');
  head = el.querySelector('.tl-head');
  bubble = el.querySelector('.tl-bubble');
  bar.addEventListener('pointerdown', onDown);
  bar.addEventListener('pointermove', onMove);
  bar.addEventListener('pointerup', onUp);
  bar.addEventListener('pointercancel', onUp);
  bar.addEventListener('pointerleave', () => { if (!drag) hideBubble(); });
}

// ---------------------------------------------------------------- building
export function rebuild(T = Infinity, force = false) {
  if (!bar || !S.home) return;
  const tl = timeline();
  const mode = settings.highlights;
  const windows = mode !== 'full' && mode !== 'commentary' ? S.windows[mode] || [] : [];
  const marks = S.markers.filter((m) => m.kind !== 'period' && (!settings.hideScores || m.t <= T));
  const key = `${S.sig}:${tl.total}:${mode}:${windows.length}:${windows[0]?.from}:${marks.length}`;
  if (key === builtKey && !force) return;
  builtKey = key;
  const pct = (v) => `${(v * 100).toFixed(3)}%`;
  segLayer.innerHTML = tl.segs.map((s) => `<div class="tl-seg ${s.from === null ? 'future' : ''}" style="left:${pct(s.off / tl.total)};width:${pct(s.len / tl.total)}">
      <div class="tl-avail"></div><div class="tl-fill"></div></div>`).join('');
  bandLayer.innerHTML = windows.map((w) => {
    const a = tl.toPos(w.from), b = tl.toPos(w.to);
    return `<span class="band" style="left:${pct(a)};width:${pct(Math.max(0.003, b - a))}"></span>`;
  }).join('');
  markLayer.innerHTML = marks.map((m) => {
    const lead = m.kind === 'goal' ? 14000 : 6000;
    const col = m.team ? teamOf(m.team).kitColor : '#888';
    const inner = m.kind === 'goal' ? icons.ball : m.kind === 'sub' ? icons.sub : '';
    return `<span class="tl-mark ${m.kind}" data-t="${m.t - lead}" data-at="${m.t}" style="left:${pct(tl.toPos(m.t))};--tc:${col}" title="${esc(m.label)}">${inner}</span>`;
  }).join('');
  lastHead = -1;
}

// Cheap per-frame update: how much of each half is played and available.
export function render(T) {
  if (!bar || !S.home) return;
  const tl = timeline();
  const pos = tl.toPos(T);
  if (Math.abs(pos - lastHead) < 0.0004) return;
  lastHead = pos;
  head.style.left = `${pos * 100}%`;
  const segs = segLayer.children;
  tl.segs.forEach((s, i) => {
    const el = segs[i];
    if (!el || s.from === null) return;
    el.firstElementChild.style.width = `${clamp((S.latestT - s.from) / s.len, 0, 1) * 100}%`;
    el.lastElementChild.style.width = `${clamp((T - s.from) / s.len, 0, 1) * 100}%`;
  });
}

// ---------------------------------------------------------------- bubble
function nearestMoment(T) {
  let best = null, bd = 40000;
  for (const m of S.moments || []) {
    const d = Math.abs(m.t - T);
    const weight = m.kind === 'goal' || m.kind === 'red' ? 0.5 : 1;
    if (d * weight < bd) { bd = d * weight; best = m; }
  }
  return best;
}

function showBubble(T, x, speedLabel = '') {
  const c = matchClock(T);
  const st = stateAt(T);
  const m = nearestMoment(T);
  bubble.innerHTML = `<b>${c.main}${c.added ? ` <span class="add">${c.added}</span>` : ''}</b>
    <span class="ph">${esc(c.phase)} · ${esc(S.home.abbr)} ${st.hs}–${st.as} ${esc(S.away.abbr)}</span>
    ${m ? `<span class="mo" style="--tc:${m.team ? teamOf(m.team).kitColor : '#666'}">${esc(m.ct)} ${esc(m.text)}</span>` : ''}
    ${speedLabel ? `<em class="${speedLabel === 'Full speed' ? '' : 'slow'}">${speedLabel}${speedLabel === 'Full speed' ? ' · move away from the bar to slow down' : ''}</em>` : ''}`;
  bubble.hidden = false;
  const r = bar.getBoundingClientRect();
  const w = bubble.offsetWidth;
  bubble.style.left = `${clamp(x - r.left - w / 2, -4, r.width - w + 4)}px`;
}
function hideBubble() { bubble.hidden = true; }

// ---------------------------------------------------------------- dragging
function snapped(rawT, rect) {
  const tl = timeline();
  const x = tl.toPos(rawT) * rect.width;
  let best = null, bd = 9;
  for (const el of markLayer.children) {
    const at = Number(el.dataset.at);
    const d = Math.abs(tl.toPos(at) * rect.width - x);
    if (d < bd) { bd = d; best = el; }
  }
  return best ? Number(best.dataset.t) : null;
}

function onDown(e) {
  if (e.button > 0 || !S.home) return;
  const rect = bar.getBoundingClientRect();
  const tl = timeline();
  const headX = rect.left + tl.toPos(S.T) * rect.width;
  const mark = e.target.closest('.tl-mark');
  // Grabbing the playhead keeps it where it is; anywhere else jumps there first.
  let T = Math.abs(e.clientX - headX) < 24 ? S.T : mark ? Number(mark.dataset.t) : tl.fromPos((e.clientX - rect.left) / rect.width);
  T = clamp(T, S.firstT, S.latestT);
  drag = { id: e.pointerId, rect, startY: e.clientY, lastX: e.clientX, raw: T, T, label: 'Full speed' };
  try { bar.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  bar.classList.add('dragging');
  api.begin();
  api.scrub(T);
  showBubble(T, e.clientX, 'Full speed');
  e.preventDefault();
}

function onMove(e) {
  if (!drag) {
    // Hover preview with a mouse: where would a click go?
    if (e.pointerType !== 'mouse' || !S.home) return;
    const r = bar.getBoundingClientRect();
    showBubble(timeline().fromPos((e.clientX - r.left) / r.width), e.clientX);
    return;
  }
  if (e.pointerId !== drag.id) return;
  const [, factor, label] = speedFor(Math.abs(e.clientY - drag.startY));
  const tl = timeline();
  const msPerPx = tl.total / drag.rect.width;
  drag.raw = clamp(drag.raw + (e.clientX - drag.lastX) * msPerPx * factor, S.firstT, S.latestT);
  drag.lastX = e.clientX;
  const snap = factor === 1 ? snapped(drag.raw, drag.rect) : null;
  const T = snap ?? drag.raw;
  if (snap !== null && drag.T !== snap && navigator.vibrate) navigator.vibrate(6);
  drag.T = T;
  api.scrub(T);
  const x = drag.rect.left + tl.toPos(T) * drag.rect.width;
  showBubble(T, x, label);
}

function onUp(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const T = drag.T;
  drag = null;
  bar.classList.remove('dragging');
  hideBubble();
  api.end(T);
}
