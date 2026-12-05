// Canvas drawing: pitch, players, ball, camera.

import { S, PW, PH, settings, clamp, lerp, dist } from './state.js';
import { cardsAt, injuredAt, minutesPlayed, ratingsAt, ratingColour, teamOf } from './data.js';

const canvas = document.getElementById('pitch');
const ctx = canvas.getContext('2d');
export const view = { s: 8, ox: 0, oy: 0, W: 0, H: 0, zoom: 1 };
const cam = { x: PW / 2, y: PH / 2, zoom: 1 };
const trail = [];

export function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(200, r.width), H = Math.max(150, r.height);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.W = W;
  view.H = H;
}

function updateCamera(ball, dt, snap) {
  const m = 4;
  const sFull = Math.min(view.W / (PW + 2 * m), view.H / (PH + 2 * m));
  const wantZoom = settings.camera === 'follow' ? settings.zoom : 1;
  cam.zoom = snap ? wantZoom : lerp(cam.zoom, wantZoom, Math.min(1, dt * 4));
  const s = sFull * cam.zoom;
  const hw = view.W / s / 2, hh = view.H / s / 2;
  const k = snap ? 1 : Math.min(1, dt * 2.5);
  cam.x = lerp(cam.x, ball.x, k);
  cam.y = lerp(cam.y, ball.y, k);
  const cx = hw * 2 >= PW + 2 * m ? PW / 2 : clamp(cam.x, hw - m, PW + m - hw);
  const cy = hh * 2 >= PH + 2 * m ? PH / 2 : clamp(cam.y, hh - m, PH + m - hh);
  view.s = s;
  view.zoom = cam.zoom;
  view.ox = view.W / 2 - cx * s;
  view.oy = view.H / 2 - cy * s;
}

export const px = (x) => view.ox + x * view.s;
export const py = (y) => view.oy + y * view.s;
export function toPitch(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left - view.ox) / view.s, y: (clientY - r.top - view.oy) / view.s };
}

// ---------------------------------------------------------------- pitch
function drawPitch(T) {
  const { s, W, H } = view;
  ctx.fillStyle = '#1b5c34';
  ctx.fillRect(0, 0, W, H);
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = settings.stripes && i % 2 ? '#24773f' : '#20693a';
    ctx.fillRect(px((PW / stripes) * i), py(0), (PW / stripes) * s + 0.6, PH * s);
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
    for (const cy of [0, PH]) {
      ctx.beginPath();
      ctx.arc(px(gx), py(cy), 1 * s, left ? (cy ? -Math.PI / 2 : 0) : (cy ? Math.PI : Math.PI / 2), left ? (cy ? 0 : Math.PI / 2) : (cy ? Math.PI * 1.5 : Math.PI));
      ctx.stroke();
    }
    drawGoal(left, T);
  }
}

function drawGoal(left, T) {
  const s = view.s;
  const depth = 2;
  const x0 = left ? -depth : PW, y0 = PH / 2 - 3.66;
  // Net bulge for a goal just scored at this end.
  let bulge = 0;
  for (const g of S.goals) {
    const dt = T - g.t;
    if (dt < 0 || dt > 1400) continue;
    const ball = S.kf.find((f) => f.t === g.t);
    if (ball && (ball.x < PW / 2) === left) bulge = Math.sin((dt / 1400) * Math.PI) * 0.9 * (1 - dt / 1400 * 0.5);
  }
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.fillRect(px(x0), py(y0), depth * s, 7.32 * s);
  ctx.strokeStyle = 'rgba(255,255,255,.28)';
  ctx.lineWidth = 0.8;
  const back = left ? x0 - bulge : x0 + depth + bulge;
  for (let i = 0; i <= 8; i++) {
    const y = y0 + (7.32 / 8) * i;
    const mid = 1 - Math.abs(i - 4) / 4;
    ctx.beginPath();
    ctx.moveTo(px(left ? 0 : PW), py(y));
    ctx.lineTo(px(left ? back + (1 - mid) * bulge : back - (1 - mid) * bulge), py(y));
    ctx.stroke();
  }
  for (let j = 1; j <= 3; j++) {
    const x = left ? -depth * (j / 3) - bulge * (j / 3) : PW + depth * (j / 3) + bulge * (j / 3);
    ctx.beginPath(); ctx.moveTo(px(x), py(y0)); ctx.lineTo(px(x), py(y0 + 7.32)); ctx.stroke();
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(2, 0.2 * s);
  ctx.strokeRect(px(x0), py(y0), depth * s, 7.32 * s);
  ctx.restore();
}

// ---------------------------------------------------------------- players
function drawPlayers(T, carrierId, st, ball) {
  const s = view.s;
  const r = clamp(0.95 * s * settings.markerSize, 6, 24);
  const ratings = settings.ratings ? ratingsAt(T) : null;
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
  const order = [...S.disp.entries()].sort((a, b) => (a[0] === carrierId) - (b[0] === carrierId));
  for (const [id, d] of order) {
    const info = S.info.get(id);
    if (!info) continue;
    const team = teamOf(info.team);
    const kit = info.gk ? team.gkColor : team.kitColor;
    const txt = info.gk ? team.gkText : team.textColor;
    const X = px(d.x), Y = py(d.y);
    const selected = S.selected === id;
    const carrier = id === carrierId;
    if (selected) {
      ctx.beginPath(); ctx.arc(X, Y, r + 6, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(X + 1.4, Y + 2, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fill();
    if (settings.directions) {
      // Facing arrow: the way they're running, or toward the ball when standing.
      const ang = (d.speed || 0) > 0.8 && d.dir !== undefined ? d.dir : Math.atan2(ball.y - d.y, ball.x - d.x);
      const tip = r + Math.max(4, r * 0.45);
      ctx.beginPath();
      ctx.moveTo(X + Math.cos(ang) * tip, Y + Math.sin(ang) * tip);
      ctx.lineTo(X + Math.cos(ang + 0.5) * (r - 1), Y + Math.sin(ang + 0.5) * (r - 1));
      ctx.lineTo(X + Math.cos(ang - 0.5) * (r - 1), Y + Math.sin(ang - 0.5) * (r - 1));
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fill();
    }
    ctx.beginPath(); ctx.arc(X, Y, r, 0, Math.PI * 2); ctx.fillStyle = kit; ctx.fill();
    ctx.lineWidth = carrier || selected ? 2.6 : 1.4;
    ctx.strokeStyle = carrier ? '#ffe066' : selected ? '#fff' : 'rgba(255,255,255,.9)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (settings.numbers) {
      ctx.fillStyle = txt;
      ctx.font = `700 ${Math.round(r * 1.0)}px ${font}`;
      ctx.fillText(info.jersey ?? '', X, Y + 0.5);
    }
    let below = Y + r + 2;
    const showName = settings.names === 'all' || S.pinned.has(id) || (settings.names === 'carrier' && (carrier || selected));
    if (showName && s > 4) {
      const fs = Math.round(clamp(s * 1.25, 9, 15));
      ctx.font = `${carrier || selected ? 700 : 500} ${fs}px ${font}`;
      ctx.fillStyle = carrier ? '#ffe066' : 'rgba(255,255,255,.9)';
      ctx.shadowColor = 'rgba(0,0,0,.85)';
      ctx.shadowBlur = 3;
      ctx.fillText(info.short || '', X, below + fs / 2 + 1);
      ctx.shadowBlur = 0;
      below += fs + 2;
    }
    if (settings.condition) {
      const cond = clamp(100 - minutesPlayed(id, T) * 0.22, 0, 100);
      const w = r * 1.8;
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.fillRect(X - w / 2, below, w, 3);
      ctx.fillStyle = cond > 85 ? '#3ddc84' : cond > 75 ? '#e8d65b' : '#ef5a5a';
      ctx.fillRect(X - w / 2, below, (w * cond) / 100, 3);
    }
    if (ratings && ratings.has(id) && minutesPlayed(id, T) >= 8) {
      const v = ratings.get(id);
      const bx = X + r * 0.85, by = Y - r * 0.85, br = Math.max(7, r * 0.62);
      ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = ratingColour(v); ctx.fill();
      ctx.fillStyle = '#111';
      ctx.font = `700 ${Math.round(br * 1.05)}px ${font}`;
      ctx.fillText(v.toFixed(1), bx, by + 0.5);
    }
    if (settings.cards) {
      const c = cardsAt(id, T);
      if (c.yellow || c.red) {
        const cw = Math.max(5, r * 0.5), ch = cw * 1.35;
        const cx = X - r * 0.95 - cw / 2, cy = Y - r * 0.95 - ch / 2;
        ctx.fillStyle = c.red ? '#e5383b' : '#f5c542';
        ctx.fillRect(cx, cy, cw, ch);
        ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1; ctx.strokeRect(cx, cy, cw, ch);
      }
    }
    if (injuredAt(id, T)) {
      const ix = X + r * 0.9, iy = Y + r * 0.9, is = Math.max(6, r * 0.55);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ix, iy, is, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e5383b';
      ctx.fillRect(ix - is * 0.18, iy - is * 0.6, is * 0.36, is * 1.2);
      ctx.fillRect(ix - is * 0.6, iy - is * 0.18, is * 1.2, is * 0.36);
    }
  }
}

// ---------------------------------------------------------------- ball
function drawBall(ball, snap) {
  const s = view.s;
  if (snap) trail.length = 0;
  trail.push({ x: ball.x, y: ball.y });
  if (trail.length > 28) trail.shift();
  if (settings.trail && trail.length > 2) {
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1], b = trail[i];
      if (dist(a, b) > 8) continue;
      ctx.strokeStyle = `rgba(255,255,255,${(i / trail.length) * 0.45})`;
      ctx.lineWidth = Math.max(1, 0.18 * s) * (i / trail.length);
      ctx.beginPath(); ctx.moveTo(px(a.x), py(a.y)); ctx.lineTo(px(b.x), py(b.y)); ctx.stroke();
    }
  }
  if (settings.passLines && ball.flight && ball.A && ball.B) {
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = ball.A.kind === 'shot' ? 'rgba(255,170,60,.9)' : 'rgba(255,255,255,.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(px(ball.A.x), py(ball.A.y)); ctx.lineTo(px(ball.B.x), py(ball.B.y)); ctx.stroke();
    ctx.restore();
  }
  const r = clamp(0.5 * s, 3.5, 10) * (1 + ball.h * 0.06);
  ctx.beginPath();
  ctx.arc(px(ball.x) + ball.h * 0.6, py(ball.y) + ball.h * 0.9 + 1.5, r * 0.9, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.fill();
  ctx.beginPath(); ctx.arc(px(ball.x), py(ball.y), r, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.lineWidth = 1.2; ctx.strokeStyle = '#111'; ctx.stroke();
}

function drawOffsides(T) {
  for (const o of S.offsides) {
    if (T < o.t || T > o.t + 3500) continue;
    const top = o.y < PH / 2;
    const X = px(o.x), Y = py(top ? -1.2 : PH + 1.2);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X, Y - 16); ctx.stroke();
    ctx.fillStyle = '#f5c542';
    ctx.fillRect(X, Y - 16, 11, 8);
    ctx.fillStyle = '#e5383b';
    ctx.fillRect(X, Y - 16, 5.5, 4); ctx.fillRect(X + 5.5, Y - 12, 5.5, 4);
  }
}

export function render({ T, ball, st, carrier, dt, snap }) {
  updateCamera(ball, dt, snap);
  drawPitch(T);
  drawOffsides(T);
  drawPlayers(T, carrier, st, ball);
  drawBall(ball, snap);
}

// Small static pitch for the analysis panel.
export function drawMiniPitch(c, draw) {
  const g = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  c.width = W * dpr; c.height = H * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const m = 2;
  const s = Math.min(W / (PW + 2 * m), H / (PH + 2 * m));
  const ox = (W - PW * s) / 2, oy = (H - PH * s) / 2;
  const X = (x) => ox + x * s, Y = (y) => oy + y * s;
  g.fillStyle = '#1d5f37'; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1;
  g.strokeRect(X(0), Y(0), PW * s, PH * s);
  g.beginPath(); g.moveTo(X(PW / 2), Y(0)); g.lineTo(X(PW / 2), Y(PH)); g.stroke();
  g.beginPath(); g.arc(X(PW / 2), Y(PH / 2), 9.15 * s, 0, Math.PI * 2); g.stroke();
  g.strokeRect(X(0), Y(PH / 2 - 20.16), 16.5 * s, 40.32 * s);
  g.strokeRect(X(PW - 16.5), Y(PH / 2 - 20.16), 16.5 * s, 40.32 * s);
  draw(g, X, Y, s);
}
