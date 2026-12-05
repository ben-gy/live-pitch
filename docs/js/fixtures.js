// Fixtures filter: teams (any number), a date preset or a custom range picked on
// our own calendar, and saved filters. The current filter is remembered.

import { esc } from './state.js';
import { icons } from './icons.js';
import { createSelect, createMultiSelect } from './select.js';

const KEY = 'livePitch.fixtureFilter';
const SAVED_KEY = 'livePitch.savedFilters';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const blank = () => ({ teams: [], range: 'all', from: null, to: null });

let filter = { ...blank(), ...read(KEY, {}) };
let saved = read(SAVED_KEY, []);
let all = [];
let onRender = () => {};
let teamSel = null, rangeSel = null, root = null;
let calMonth = null;
let teamNames = new Map();

const RANGES = [
  { value: 'all', label: 'All season' },
  { value: 'today', label: 'Today' },
  { value: 'next7', label: 'Next 7 days' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'month', label: 'This month' },
  { value: 'live', label: 'Live now' },
  { value: 'played', label: 'Played' },
  { value: 'upcoming', label: 'Still to play' },
  { value: 'custom', label: 'Pick dates', hint: 'A day or a range on the calendar' },
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const shortDay = (k) => fromKey(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function matches(f, flt = filter) {
  if (flt.teams.length && !flt.teams.includes(f.home?.id) && !flt.teams.includes(f.away?.id)) return false;
  const d = new Date(f.date);
  const today = startOfDay(new Date());
  const k = dayKey(d);
  switch (flt.range) {
    case 'today': return k === dayKey(today);
    case 'next7': return d >= today && d < new Date(+today + 7 * 864e5);
    case 'last7': return d >= new Date(+today - 6 * 864e5) && d < new Date(+today + 864e5);
    case 'month': return d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    case 'live': return f.state === 'in';
    case 'played': return f.state === 'post';
    case 'upcoming': return f.state === 'pre' || f.state === 'in';
    case 'custom': return (!flt.from || k >= flt.from) && (!flt.to || k <= (flt.to || flt.from));
    default: return true;
  }
}

function describe(flt) {
  const teams = flt.teams.map((id) => teamNames.get(id)).filter(Boolean);
  const range = flt.range === 'custom'
    ? (flt.from ? (flt.to && flt.to !== flt.from ? `${shortDay(flt.from)} to ${shortDay(flt.to)}` : shortDay(flt.from)) : 'Pick dates')
    : RANGES.find((r) => r.value === flt.range)?.label;
  return [teams.length > 2 ? `${teams.slice(0, 2).join(', ')} +${teams.length - 2}` : teams.join(', '), flt.range !== 'all' ? range : '']
    .filter(Boolean).join(' · ') || 'All fixtures';
}

const same = (a, b) => a.range === b.range && (a.from || null) === (b.from || null) && (a.to || null) === (b.to || null)
  && a.teams.length === b.teams.length && a.teams.every((t) => b.teams.includes(t));

function persist() {
  localStorage.setItem(KEY, JSON.stringify(filter));
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
}

function apply() {
  persist();
  const shown = all.filter((f) => matches(f));
  onRender(shown, all.length, describe(filter));
  renderSaved();
  renderCalendar();
}

// ---------------------------------------------------------------- calendar
function renderCalendar() {
  const cal = root.querySelector('.fx-cal');
  cal.hidden = filter.range !== 'custom';
  if (cal.hidden) return;
  if (!calMonth) {
    const base = filter.from ? fromKey(filter.from) : new Date();
    calMonth = new Date(base.getFullYear(), base.getMonth(), 1);
  }
  const days = new Set(all.map((f) => dayKey(new Date(f.date))));
  const first = new Date(calMonth);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const inMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const today = dayKey(new Date());
  const to = filter.to || filter.from;
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span></span>';
  for (let d = 1; d <= inMonth; d++) {
    const k = dayKey(new Date(first.getFullYear(), first.getMonth(), d));
    const cls = [
      days.has(k) ? 'games' : '',
      k === today ? 'today' : '',
      filter.from && to && k >= filter.from && k <= to ? 'in' : '',
      k === filter.from ? 'start' : '',
      k === to ? 'end' : '',
    ].join(' ');
    cells += `<button type="button" class="day ${cls}" data-day="${k}" aria-label="${k}">${d}</button>`;
  }
  cal.innerHTML = `<div class="cal-head">
      <button type="button" class="ib cal-nav" data-step="-1" aria-label="Previous month">${icons.chevLeft}</button>
      <b>${MONTHS[first.getMonth()]} ${first.getFullYear()}</b>
      <button type="button" class="ib cal-nav" data-step="1" aria-label="Next month">${icons.chevRight}</button>
    </div>
    <div class="cal-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w) => `<i>${w}</i>`).join('')}${cells}</div>
    <div class="cal-foot"><span>${filter.from ? `${shortDay(filter.from)}${filter.to && filter.to !== filter.from ? ` to ${shortDay(filter.to)}` : ''}` : 'Tap a day, then another to make a range'}</span>
      ${filter.from ? '<button type="button" class="link" data-clear>Clear dates</button>' : ''}</div>`;
}

function pickDay(k) {
  if (!filter.from || (filter.from && filter.to)) { filter.from = k; filter.to = null; }
  else if (k < filter.from) { filter.to = filter.from; filter.from = k; }
  else filter.to = k;
  apply();
}

// ---------------------------------------------------------------- saved filters
function renderSaved() {
  const box = root.querySelector('.fx-saved');
  box.innerHTML = saved.map((s, i) => `<span class="chip ${same(s, filter) ? 'on' : ''}" data-i="${i}">
      <button type="button" class="chip-go" data-i="${i}">${icons.bookmark}${esc(s.name)}</button>
      <button type="button" class="chip-x" data-del="${i}" aria-label="Delete ${esc(s.name)}">${icons.close}</button></span>`).join('')
    + (saved.some((s) => same(s, filter)) || same(filter, blank()) ? '' : `<button type="button" class="chip add" data-save>${icons.plus}Save this filter</button>`);
}

function openSaveForm() {
  const form = root.querySelector('.fx-save-form');
  form.hidden = false;
  const input = form.querySelector('input');
  input.value = describe(filter);
  input.focus();
  input.select();
}

// ---------------------------------------------------------------- mount
export function mount(container, render) {
  onRender = render;
  if (root) return;
  root = document.createElement('div');
  root.className = 'fx-bar';
  root.innerHTML = `<div class="fx-selects"></div>
    <div class="fx-cal" hidden></div>
    <div class="fx-saved"></div>
    <form class="fx-save-form" hidden>
      <input type="text" maxlength="40" aria-label="Filter name" placeholder="Name this filter">
      <button type="submit" class="cb small primary">Save</button>
      <button type="button" class="cb small" data-cancel>Cancel</button>
    </form>`;
  container.append(root);
  teamSel = createMultiSelect({
    options: [], values: filter.teams, allLabel: 'All teams', label: 'Teams',
    onChange: (v) => { filter.teams = v; apply(); },
  });
  rangeSel = createSelect({
    options: RANGES, value: filter.range, label: 'Dates', align: 'right',
    onChange: (v) => { filter.range = v; if (v !== 'custom') { filter.from = null; filter.to = null; } calMonth = null; apply(); },
  });
  root.querySelector('.fx-selects').append(teamSel.root, rangeSel.root);
  root.addEventListener('click', (e) => {
    const day = e.target.closest('[data-day]');
    if (day) return pickDay(day.dataset.day);
    const nav = e.target.closest('[data-step]');
    if (nav) { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + Number(nav.dataset.step), 1); return renderCalendar(); }
    if (e.target.closest('[data-clear]')) { filter.from = null; filter.to = null; return apply(); }
    const del = e.target.closest('[data-del]');
    if (del) { saved.splice(Number(del.dataset.del), 1); return apply(); }
    const go = e.target.closest('.chip-go');
    if (go) {
      const s = saved[Number(go.dataset.i)];
      filter = { teams: [...s.teams], range: s.range, from: s.from || null, to: s.to || null };
      teamSel.values = filter.teams;
      rangeSel.value = filter.range;
      calMonth = null;
      return apply();
    }
    if (e.target.closest('[data-save]')) return openSaveForm();
    if (e.target.closest('[data-cancel]')) root.querySelector('.fx-save-form').hidden = true;
  });
  root.querySelector('.fx-save-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = root.querySelector('.fx-save-form input').value.trim() || describe(filter);
    saved.push({ name, ...filter, teams: [...filter.teams] });
    root.querySelector('.fx-save-form').hidden = true;
    apply();
  });
}

export function setFixtures(list) {
  all = list;
  const teams = new Map();
  for (const f of list) for (const t of [f.home, f.away]) if (t?.id) teams.set(t.id, t);
  teamNames = new Map([...teams.values()].map((t) => [t.id, t.short || t.name]));
  teamSel.setOptions([...teams.values()]
    .sort((a, b) => (a.short || a.name).localeCompare(b.short || b.name))
    .map((t) => ({ value: t.id, label: t.short || t.name, swatch: t.color ? `#${t.color}` : null })));
  teamSel.values = filter.teams.filter((id) => teams.has(id));
  apply();
}
