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
