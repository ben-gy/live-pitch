// Jog wheel: a ribbed wheel you drag left (back) or right (forward). Speed
// decides the step: drag slowly to move a second or so at a time, spin it fast to
// cover minutes, and a hard flick keeps it spinning until it slows to a stop.
// The mouse wheel and trackpad work the same way over the wheel or timeline.

let api = { begin() {}, nudge() {}, end() {} };
let el, ribs, readout;
let offset = 0;
let spin = null;
let wheelIdle = null;
let wheelLast = 0;
let wheelV = 0;

// Match time per pixel of wheel travel, from how fast the wheel is moving (px/s).
function rate(v) {
  return Math.min(6000, Math.max(80, 80 * (Math.abs(v) / 40) ** 1.35));
}
const label = (r) => (r < 260 ? 'Fine' : r < 1500 ? 'Steady' : 'Fast');

function turn(dx, v) {
  const r = rate(v);
  offset += dx;
  ribs.style.backgroundPositionX = `${offset}px`;
  const ms = dx * r;
  readout.textContent = label(r);
  el.dataset.speed = label(r).toLowerCase();
  api.nudge(ms, label(r));
}

function stopSpin() {
  if (spin) cancelAnimationFrame(spin.raf);
  spin = null;
}

export function mountJog(container, handlers) {
  api = handlers;
  el = container;
  el.classList.add('jog');
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', 'Jog wheel: drag left or right, slowly for small steps and fast for big ones');
  el.innerHTML = '<div class="jog-ribs"></div><div class="jog-shade"></div><span class="jog-readout">Jog</span>';
  ribs = el.querySelector('.jog-ribs');
  readout = el.querySelector('.jog-readout');
  let drag = null;

  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    stopSpin();
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    drag = { id: e.pointerId, x: e.clientX, t: performance.now(), v: 0 };
    el.classList.add('active');
    api.begin();
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now();
    const dx = e.clientX - drag.x;
    const dt = Math.max(4, now - drag.t);
    drag.v = drag.v * 0.55 + ((dx / dt) * 1000) * 0.45;
    drag.x = e.clientX;
    drag.t = now;
    if (dx) turn(dx, drag.v);
  });
  const release = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const v = performance.now() - drag.t > 80 ? 0 : drag.v;
    drag = null;
    if (Math.abs(v) > 700) {
      // A flick keeps the wheel spinning, slowing like a real one.
      spin = { v, last: performance.now() };
      const step = (now) => {
        const dt = Math.min(50, now - spin.last);
        spin.last = now;
        spin.v *= 0.93 ** (dt / 16);
        turn((spin.v * dt) / 1000, spin.v);
        if (Math.abs(spin.v) < 90) { stopSpin(); el.classList.remove('active'); readout.textContent = 'Jog'; api.end(); return; }
        spin.raf = requestAnimationFrame(step);
      };
      spin.raf = requestAnimationFrame(step);
      return;
    }
    el.classList.remove('active');
    readout.textContent = 'Jog';
    api.end();
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    api.begin();
    api.nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10000 : 1000), 'Fine');
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(() => { wheelIdle = null; api.end(); }, 400);
  });
}

// Mouse wheel or trackpad over an element jogs the match.
export function attachWheel(target) {
  target.addEventListener('wheel', (e) => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    stopSpin();
    const now = performance.now();
    const dt = Math.max(8, now - wheelLast);
    wheelLast = now;
    const px = e.deltaMode === 1 ? d * 16 : d;
    wheelV = wheelV * 0.5 + ((px / dt) * 1000) * 0.5;
    if (!wheelIdle) api.begin();
    clearTimeout(wheelIdle);
    turn(px, wheelV);
    wheelIdle = setTimeout(() => { wheelIdle = null; readout.textContent = 'Jog'; api.end(); }, 350);
  }, { passive: false });
}
