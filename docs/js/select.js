// Custom dropdown: a button showing the current choice and a styled list.
// Keyboard: Enter/Space/Arrow opens, arrows move, Enter picks, Escape closes.

import { icons } from './icons.js';

let openMenu = null;
document.addEventListener('pointerdown', (e) => {
  if (openMenu && !openMenu.root.contains(e.target)) openMenu.close();
});

export function createSelect({ options, value, onChange, label = '', compact = false, align = 'left' }) {
  const root = document.createElement('div');
  root.className = `dd${compact ? ' compact' : ''}`;
  const id = `dd-${Math.random().toString(36).slice(2, 8)}`;
  root.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}">
      ${label ? `<span class="dd-label">${label}</span>` : ''}<span class="dd-value"></span>${icons.chevron}</button>
    <ul class="dd-list ${align}" role="listbox" id="${id}" tabindex="-1"></ul>`;
  const btn = root.querySelector('.dd-btn');
  const list = root.querySelector('.dd-list');
  let current = value;
  let active = 0;
  let opts = options;

  function render() {
    const cur = opts.find((o) => o.value === current) || opts[0];
    root.querySelector('.dd-value').textContent = cur ? cur.short || cur.label : '';
    list.innerHTML = opts.map((o, i) => `<li role="option" data-i="${i}" aria-selected="${o.value === current}" class="${i === active ? 'active' : ''}">
        <span>${o.label}${o.hint ? `<small>${o.hint}</small>` : ''}</span>${o.value === current ? icons.check : ''}</li>`).join('');
  }
  function open() {
    if (openMenu && openMenu !== api) openMenu.close();
    active = Math.max(0, opts.findIndex((o) => o.value === current));
    render();
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    openMenu = api;
    // Open upward when there's no room below.
    const r = btn.getBoundingClientRect();
    root.classList.toggle('up', window.innerHeight - r.bottom < Math.min(320, opts.length * 44 + 16) && r.top > window.innerHeight - r.bottom);
    list.focus({ preventScroll: true });
  }
  function close() {
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (openMenu === api) openMenu = null;
  }
  function pick(i) {
    const o = opts[i];
    if (!o) return;
    current = o.value;
    close();
    render();
    btn.focus({ preventScroll: true });
    onChange?.(o.value);
  }
  btn.addEventListener('click', () => (root.classList.contains('open') ? close() : open()));
  btn.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) pick(Number(li.dataset.i));
  });
  list.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(opts.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' || e.key === ' ') { pick(active); e.preventDefault(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { close(); btn.focus(); }
    e.stopPropagation();
  });

  const api = {
    root,
    close,
    get value() { return current; },
    set value(v) { current = v; render(); },
    setOptions(o, v = current) { opts = o; current = v; render(); },
  };
  render();
  return api;
}

// Multi-choice dropdown: tick any number of options. The button reads
// "All teams", "Chelsea" or "Chelsea +2". The first row clears the choice.
export function createMultiSelect({ options, values = [], onChange, label = '', allLabel = 'All', align = 'left' }) {
  const root = document.createElement('div');
  root.className = 'dd multi';
  const id = `dd-${Math.random().toString(36).slice(2, 8)}`;
  root.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}">
      ${label ? `<span class="dd-label">${label}</span>` : ''}<span class="dd-value"></span>${icons.chevron}</button>
    <ul class="dd-list ${align}" role="listbox" aria-multiselectable="true" id="${id}" tabindex="-1"></ul>`;
  const btn = root.querySelector('.dd-btn');
  const list = root.querySelector('.dd-list');
  let opts = options;
  let chosen = new Set(values);
  let active = 0;

  function summary() {
    const picked = opts.filter((o) => chosen.has(o.value));
    if (!picked.length) return allLabel;
    return picked.length === 1 ? picked[0].label : `${picked[0].label} +${picked.length - 1}`;
  }
  function render() {
    root.querySelector('.dd-value').textContent = summary();
    root.classList.toggle('has-value', chosen.size > 0);
    const rows = [{ value: '__all', label: allLabel }, ...opts];
    list.innerHTML = rows.map((o, i) => {
      const on = o.value === '__all' ? chosen.size === 0 : chosen.has(o.value);
      return `<li role="option" data-i="${i}" aria-selected="${on}" class="${i === active ? 'active' : ''}">
        <span class="opt">${o.swatch ? `<i class="sw" style="background:${o.swatch}"></i>` : ''}${o.label}</span>
        <span class="tick ${on ? 'on' : ''}">${on ? icons.check : ''}</span></li>`;
    }).join('');
  }
  function toggle(i) {
    if (i === 0) chosen.clear();
    else {
      const v = opts[i - 1].value;
      if (chosen.has(v)) chosen.delete(v); else chosen.add(v);
    }
    active = i;
    render();
    onChange?.([...chosen]);
  }
  function open() {
    if (openMenu && openMenu !== api) openMenu.close();
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    openMenu = api;
    render();
    const r = btn.getBoundingClientRect();
    root.classList.toggle('up', window.innerHeight - r.bottom < 260 && r.top > window.innerHeight - r.bottom);
    list.focus({ preventScroll: true });
  }
  function close() {
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (openMenu === api) openMenu = null;
  }
  btn.addEventListener('click', () => (root.classList.contains('open') ? close() : open()));
  btn.addEventListener('keydown', (e) => { if (['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); } });
  list.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) toggle(Number(li.dataset.i)); });
  list.addEventListener('keydown', (e) => {
    const n = opts.length + 1;
    if (e.key === 'ArrowDown') { active = Math.min(n - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' || e.key === ' ') { toggle(active); e.preventDefault(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { close(); btn.focus(); }
    e.stopPropagation();
  });
  const api = {
    root,
    close,
    get values() { return [...chosen]; },
    set values(v) { chosen = new Set(v); render(); },
    setOptions(o) { opts = o; render(); },
  };
  render();
  return api;
}
