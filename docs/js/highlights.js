// The "My highlights" panel: choose what counts as a highlight, set how much
// build-up to show, play the reel, or jump to any one moment.

import { S, settings, setSetting, $, esc } from './state.js';
import { HIGHLIGHT_TYPES, buildMyHighlights, momentCounts, teamOf } from './data.js';
import { icons } from './icons.js';

let actions = { play: () => {}, jump: () => {} };

export function summary() {
  const chosen = HIGHLIGHT_TYPES.filter((h) => settings.myHighlights.includes(h.key)).map((h) => h.label);
  if (!chosen.length) return 'Nothing chosen yet';
  return chosen.length > 3 ? `${chosen.slice(0, 3).join(', ')} +${chosen.length - 3}` : chosen.join(', ');
}

const KIND_ICON = {
  goal: () => icons.ball, shot: () => icons.target, red: () => icons.card('#e5383b'), yellow: () => icons.card('#f5c542'),
  corner: () => icons.flag, freekick: () => icons.target, var: () => icons.var, offside: () => icons.flag, sub: () => icons.sub,
};

export function initHighlights(handlers) {
  actions = handlers;
  const body = $('hlBody');
  body.innerHTML = `<p class="hl-intro">Choose what counts as a highlight. <b>My highlights</b> then plays only those moments, each with its build-up, and skips everything in between.</p>
    <div class="set-group"><h3>Count as a highlight</h3><div id="hlTypes"></div></div>
    <div class="set-group"><h3>Timing</h3>
      <div class="set"><label for="hlBefore">Build-up before each moment<small id="hlBeforeVal"></small></label><input type="range" id="hlBefore" min="4" max="25" step="1"></div>
      <div class="set"><label for="hlAfter">Time after it<small id="hlAfterVal"></small></label><input type="range" id="hlAfter" min="2" max="12" step="1"></div>
    </div>
    <button type="button" class="cb primary hl-play" id="hlPlay"></button>
    <div class="set-group"><h3>In this match</h3><div id="hlMoments"></div></div>`;
  body.addEventListener('change', (e) => {
    const t = e.target.closest('[data-type]');
    if (!t) return;
    const set = new Set(settings.myHighlights);
    if (t.checked) set.add(t.dataset.type); else set.delete(t.dataset.type);
    setSetting('myHighlights', HIGHLIGHT_TYPES.map((h) => h.key).filter((k) => set.has(k)));
  });
  for (const key of ['hlBefore', 'hlAfter']) {
    const el = $(key);
    el.value = settings[key];
    el.addEventListener('input', () => setSetting(key, Number(el.value)));
  }
  $('hlPlay').addEventListener('click', () => actions.play());
  $('hlMoments').addEventListener('click', (e) => {
    const row = e.target.closest('[data-m]');
    if (row) actions.jump(S.myMoments[Number(row.dataset.m)]);
  });
}

export function renderHighlights() {
  if (!$('hlTypes')) return;
  if (S.home) buildMyHighlights();
  const counts = momentCounts();
  $('hlTypes').innerHTML = HIGHLIGHT_TYPES.map((h) => `<div class="set">
      <label for="hlt-${h.key}">${h.label}${h.hint ? `<small>${h.hint}</small>` : ''}</label>
      <span class="hl-count" title="In this match">${S.home ? counts[h.key] || 0 : ''}</span>
      <input type="checkbox" class="tg" role="switch" id="hlt-${h.key}" data-type="${h.key}" ${settings.myHighlights.includes(h.key) ? 'checked' : ''}></div>`).join('');
  for (const key of ['hlBefore', 'hlAfter']) {
    const el = $(key);
    el.value = settings[key];
    el.style.setProperty('--pct', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);
  }
  $('hlBeforeVal').textContent = `${settings.hlBefore} seconds`;
  $('hlAfterVal').textContent = `${settings.hlAfter} seconds (goals get 6 more for the celebration)`;
  const n = S.myMoments?.length || 0;
  $('hlPlay').innerHTML = `${icons.play}<span>${n ? `Play my highlights (${n})` : 'No highlights in this match yet'}</span>`;
  $('hlPlay').disabled = !n;
  $('hlMoments').innerHTML = n
    ? S.myMoments.map((m, i) => `<button type="button" class="hl-row" data-m="${i}" style="--tc:${m.team ? teamOf(m.team).kitColor : '#666'}">
        <span class="m">${esc(m.ct)}</span>${(KIND_ICON[m.kind] || (() => icons.dot))()}<span>${esc(m.text)}</span>${icons.play}</button>`).join('')
    : `<div class="an-legend">${S.home ? 'None of the moments you chose have happened in this match.' : 'Open a match to see its highlights.'}</div>`;
}
