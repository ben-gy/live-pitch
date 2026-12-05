// DOM side of the match screen: scorebug, commentary bar, panels, overlays, drawers.

import { S, PW, PH, settings, setSetting, $, esc, lastAt, fmtLag, clamp } from './state.js';
import {
  statsAt, ratingsAt, ratingColour, playerStatsAt, minutesPlayed, activeIds, cardsAt, teamOf, teamToAbs, isGoal, SHOT, eventsAt, matchClock,
} from './data.js';
import { basePositions } from './engine.js';
import { drawMiniPitch } from './render.js';
import { icons, drawBallIcon } from './icons.js';
import { createSelect } from './select.js';
import { summary as hlSummary } from './highlights.js';

let playById = new Map();
const setHTML = (el, html) => { if (el.__html !== html) { el.innerHTML = html; el.__html = html; } };

// Fill every <span data-icon="name"> with its SVG.
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const svg = icons[el.dataset.icon];
    if (typeof svg === 'string' && el.__icon !== el.dataset.icon) { el.innerHTML = svg; el.__icon = el.dataset.icon; }
  }
}
export function setIcon(el, name) { el.dataset.icon = name; hydrateIcons(el.parentElement || el); }

// Analysis panel choices (custom dropdowns).
let anKind = 'shots', anTeam = 'both', anTeamSel = null;
export function initUI() {
  hydrateIcons();
  const kinds = [
    { value: 'shots', label: 'Shots' }, { value: 'passes', label: 'Passes' }, { value: 'heat', label: 'Heat map' },
    { value: 'avg', label: 'Average positions' }, { value: 'xgflow', label: 'xG flow' }, { value: 'zones', label: 'Action zones' },
  ];
  const k = createSelect({ options: kinds, value: anKind, onChange: (v) => { anKind = v; renderSide(S.T, true); } });
  anTeamSel = createSelect({ options: [{ value: 'both', label: 'Both teams' }], value: 'both', onChange: (v) => { anTeam = v; renderSide(S.T, true); } });
  $('anControls').append(k.root, anTeamSel.root);
}

export function onData() {
  playById = new Map(S.plays.map((p) => [p.id, p]));
  const h = S.home, a = S.away;
  $('homeName').textContent = window.innerWidth < 520 ? h.abbr : h.short || h.name;
  $('awayName').textContent = window.innerWidth < 520 ? a.abbr : a.short || a.name;
  $('homeKit').style.background = h.kitColor;
  $('awayKit').style.background = a.kitColor;
  document.title = `${h.abbr} ${a.abbr} · Live Pitch`;
  anTeamSel?.setOptions([
    { value: 'both', label: 'Both teams' }, { value: h.id, label: h.short }, { value: a.id, label: a.short },
    { value: 'player', label: 'Selected player', hint: 'Tap a player on the pitch' },
  ], anTeam);
  buildMarkers();
  sideStamp = 0;
}

// ---------------------------------------------------------------- top bar and clock
let lastScore = '';
export function renderTop(st, T, viewT) {
  const score = `${st.hs}–${st.as}`;
  if (score !== lastScore) {
    if (lastScore) { $('scoreNum').classList.remove('flash'); void $('scoreNum').offsetWidth; $('scoreNum').classList.add('flash'); }
    $('scoreNum').textContent = score;
    lastScore = score;
  }
  // The clock shows the moment on screen, to the second, so it's obvious when it's running.
  const c = matchClock(viewT);
  const main = $('clockMain'), added = $('clockAdded'), phase = $('clockPhase');
  if (main.textContent !== c.main) main.textContent = c.main;
  if (added.textContent !== c.added) added.textContent = c.added;
  const ph = S.replay ? 'Replay' : !S.playing ? 'Paused' : c.phase;
  if (phase.textContent !== ph) phase.textContent = ph;
  $('sbClock').classList.toggle('stopped', c.stopped);
  $('sbClock').classList.toggle('paused', !S.playing && !c.stopped);
  $('pausedBadge').classList.toggle('show', !S.playing);
  const tl = $('tlClock');
  const tlText = c.main + (c.added ? ` ${c.added}` : '');
  if (tl.textContent !== tlText) tl.textContent = tlText;

  const status = S.match?.status || {};
  const el = $('status');
  let html;
  if (S.error) html = `<span style="color:#ff8a8a">${esc(S.error)}</span>`;
  else if (S.replay) html = `<span class="dot"></span>${esc(S.replay.label || 'Replay')}`;
  else if (S.mode === 'live') {
    const ht = status.name === 'STATUS_HALFTIME';
    html = `<span class="dot"></span>${ht ? 'Half-time' : S.edge ? 'Live, newest action' : 'Live'} · <b>${fmtLag(Date.now() - T)}</b> behind the real match`;
  } else {
    const label = status.state === 'in' ? 'Watching back' : 'Match replay';
    const hl = { full: 'Full match', custom: 'My highlights', comprehensive: 'Comprehensive', extended: 'Extended highlights', key: 'Key highlights', commentary: 'Commentary only' }[settings.highlights];
    // In a highlights mode, say which one of how many is playing.
    const w = settings.highlights !== 'full' && settings.highlights !== 'commentary' ? S.windows[settings.highlights] || [] : null;
    const at = w ? w.findIndex((x) => T >= x.from && T <= x.to) : -1;
    const count = w ? ` · ${at >= 0 ? `${at + 1} of ${w.length}` : `${w.length} in all`}` : '';
    html = `<span class="dot"></span>${label} · ${hl}${count} · ${settings.speed}×`;
  }
  setHTML(el, html);
  el.classList.toggle('replay', S.mode !== 'live' || !!S.replay);
  const live = status.state === 'in';
  $('btnLive').style.display = live ? '' : 'none';
  $('btnLive').classList.toggle('on', S.mode === 'live' && !S.replay && !!S.edge);
}

// ---------------------------------------------------------------- toasts (alerts)
export function toast({ title, body = '', colour = '#5fd38d', icon = 'ball', onClick = null, ms = 7000 }) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.style.borderLeftColor = colour;
  el.innerHTML = `${icons[icon] || ''}<div><b>${esc(title)}</b>${body ? `<small>${esc(body)}</small>` : ''}</div>`;
  if (onClick) el.addEventListener('click', onClick);
  $('toasts').prepend(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, ms);
  while ($('toasts').children.length > 4) $('toasts').lastChild.remove();
}

// ---------------------------------------------------------------- commentary bar
const name = (id) => S.info.get(id)?.short || '';
function phrase(p, next) {
  const who = name(p.pl[0]?.id);
  if (!who) return null;
  const to = next && next.tm === p.tm && next.pl[0]?.id && next.pl[0].id !== p.pl[0].id ? name(next.pl[0].id) : null;
  const long = p.x2 !== null && Math.hypot((p.x2 - p.x) * 1.05, (p.y2 - p.y) * 0.68) > 32;
  switch (p.ty) {
    case 'pass': return p._ok ? (to ? (long ? `${who} hits it long for ${to}` : `${who} finds ${to}`) : `${who} plays it on`) : `${who}'s pass doesn't find a teammate`;
    case 'cross': return `${who} whips in a cross`;
    case 'take-on': return `${who} goes past his man`;
    case 'tackle': return `${who} wins it back with a tackle`;
    case 'interception': return `${who} reads it and intercepts`;
    case 'clear': return `${who} clears the danger`;
    case 'aerial': return `${who} wins it in the air`;
    case 'save': return `Save by ${who}!`;
    case 'punch': return `${who} punches clear`;
    case 'dispossessed': return `${who} is dispossessed`;
    case 'throw-in': return `${who} takes the throw`;
    case 'goal-kick': return `${who} takes the goal kick`;
    case 'free-kick': return `${who} takes the free kick`;
    case 'corner-kick': return `${who} swings in the corner`;
    case 'ball-touch': return `${who} can't control it`;
    case 'blocked-pass': return `${who} blocks the pass`;
    default: return null;
  }
}

let cbKey = '';
export function renderCommBar(T) {
  const bar = $('commBar');
  if (settings.highlights === 'commentary') { bar.classList.add('hide'); return; }
  let text = null, min = '', team = null, goal = false;
  // Official commentary first (shots, cards, fouls, corners...), then live play-by-play.
  const list = S.match?.commentary || [];
  for (let k = list.length - 1; k >= 0; k--) {
    const c = list[k];
    if (!c.t || c.t > T) continue;
    const g = /^goal/i.test(c.text || '') || /^goal(?!-kick)/.test(c.type || '');
    if (T - c.t > (g ? 14000 : 6000)) break;
    text = c.text; min = c.clock || ''; goal = g;
    team = playById.get(c.playId)?.tm || null;
    break;
  }
  if (!text) {
    const i = lastAt(S.plays, T);
    for (let k = i; k >= 0 && k > i - 4; k--) {
      const p = S.plays[k];
      if ((p._t || p.t) < T - 3500) break;
      const nextOn = S.plays.slice(k + 1, k + 4).find((q) => q.x !== null);
      const ph = phrase(p, nextOn);
      if (ph) { text = ph; min = p.ct; team = p.tm; break; }
    }
  }
  const key = `${text}|${min}`;
  if (key === cbKey) return;
  cbKey = key;
  if (!text) { bar.classList.add('hide'); return; }
  bar.classList.remove('hide');
  bar.classList.toggle('goal', goal);
  bar.classList.toggle('flash', goal && settings.flashGoals);
  // Football Manager colours the commentary in the side's colours unless plain is chosen.
  const t = team ? teamOf(team) : null;
  const coloured = t && !settings.plainCommentary;
  bar.style.background = coloured ? t.kitColor : '';
  bar.style.color = coloured ? t.textColor : '';
  bar.style.borderLeftColor = t ? (coloured ? 'rgba(0,0,0,.25)' : t.kitColor) : '#666';
  $('cbMin').textContent = min;
  $('cbText').textContent = text;
}

// ---------------------------------------------------------------- overlays
let bannerTimer = null;
export function showGoal(g) {
  const team = teamOf(g.team);
  const scorer = S.info.get(g.scorer)?.name || '';
  const assist = g.assist ? S.info.get(g.assist)?.name : null;
  $('banner').innerHTML = `<div class="goal" style="background:${team.kitColor};color:${team.textColor}">GOAL!</div>
    <div class="who">${esc(scorer)}${g.og ? ' (og)' : ''}${g.pen ? ' (pen)' : ''} ${esc(g.ct)}<small>${esc(S.home.short)} ${g.score[0]}–${g.score[1]} ${esc(S.away.short)}${assist ? ` · assist ${esc(assist)}` : ''}</small></div>`;
  $('banner').classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => $('banner').classList.remove('show'), 5500);
}
export function hideGoal() { $('banner').classList.remove('show'); }

export function setReplayBadge(text) {
  if (text) $('replayBadge').innerHTML = `${icons.replay}${esc(text)}`;
  $('replayBadge').classList.toggle('show', !!text);
}

// The skip pill on the pitch: shown during replays and dead time.
// Keep the commentary bar (and the banner, Skip button and Paused badge) in the
// half of the screen away from the ball, so it never covers the goal in play.
// rel is the ball's height on screen, 0 (top) to 1 (bottom). The bar only
// switches once the ball is clearly in the other half, so it doesn't flicker.
let barAtTop = false;
let moveTimer = null;
export function placeOverlays(rel) {
  if (!Number.isFinite(rel)) return;
  const want = barAtTop ? rel > 0.4 : rel > 0.6;
  if (want === barAtTop) return;
  barAtTop = want;
  const bar = $('commBar');
  bar.classList.add('moving');
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    $('stage').classList.toggle('cb-top', barAtTop);
    requestAnimationFrame(() => bar.classList.remove('moving'));
  }, 160);
}

export function setSkipPill(label) {
  const pill = $('skipPill');
  pill.classList.toggle('show', !!label);
  if (label && $('skipPillLabel').textContent !== label) $('skipPillLabel').textContent = label;
}

let subTimer = null;
export function showSub(s) {
  const on = S.info.get(s.on), off = S.info.get(s.off);
  const team = teamOf(s.team);
  const b = $('subBoard');
  b.style.borderColor = team.kitColor;
  b.innerHTML = `<span class="off"><span class="num">${esc(off?.jersey)}</span>${icons.down}${esc(off?.short)}</span><span class="on"><span class="num">${esc(on?.jersey)}</span>${icons.up}${esc(on?.short)}</span>`;
  b.classList.add('show');
  clearTimeout(subTimer);
  subTimer = setTimeout(() => b.classList.remove('show'), 4500);
}

let varTimer = null;
export function showVar(v) {
  $('varBadge').innerHTML = `${icons.var}<b>VAR</b> ${esc(v.text.replace(/^VAR Decision:\s*/i, ''))}`;
  $('varBadge').classList.add('show');
  clearTimeout(varTimer);
  varTimer = setTimeout(() => $('varBadge').classList.remove('show'), 7000);
}

export function setDim(show, html = '') {
  $('dimmer').classList.toggle('show', show);
  if (show && $('dimText').innerHTML !== html) $('dimText').innerHTML = html;
}

function scorersHtml(T) {
  const line = (teamId) => S.goals.filter((g) => g.team === teamId && g.t <= T)
    .map((g) => `${esc(S.info.get(g.scorer)?.short || '')}${g.og ? ' (og)' : g.pen ? ' (pen)' : ''} ${esc(g.ct)}`).join(', ');
  const h = line(S.home.id), a = line(S.away.id);
  return h || a ? `<div class="scorers">${h ? `${esc(S.home.abbr)}: ${h}` : ''}${h && a ? '<br>' : ''}${a ? `${esc(S.away.abbr)}: ${a}` : ''}</div>` : '';
}

export function showBreak(kind, T) {
  const st = statsAt(T);
  const h = st[S.home.id], a = st[S.away.id];
  const poss = h.passes + a.passes ? Math.round((h.passes / (h.passes + a.passes)) * 100) : 50;
  const rows = [['Possession', `${poss}%`, `${100 - poss}%`], ['Shots', h.shots, a.shots], ['On target', h.onTarget, a.onTarget],
    ['xG', h.xg.toFixed(2), a.xg.toFixed(2)], ['Corners', h.corners, a.corners]];
  const ratings = ratingsAt(T);
  const best = (team) => [...ratings].filter(([id]) => S.info.get(id)?.team === team.id && minutesPlayed(id, T) >= 8)
    .sort((x, y) => y[1] - x[1]).slice(0, 3)
    .map(([id, v]) => `<div><span class="rt" style="background:${ratingColour(v)}">${v.toFixed(1)}</span> ${esc(S.info.get(id)?.short)}</div>`).join('');
  $('breakPanel').innerHTML = `<h3>${kind === 'FT' ? 'Full time' : 'Half-time'}</h3>
    <div class="res">${esc(S.home.short)} ${h.goals} – ${a.goals} ${esc(S.away.short)}</div>${scorersHtml(T)}
    <table>${rows.map(([l, x, y]) => `<tr><td>${x}</td><td>${l}</td><td>${y}</td></tr>`).join('')}</table>
    <div class="best"><div><h3>Top rated</h3>${best(S.home)}</div><div><h3>&nbsp;</h3>${best(S.away)}</div></div>${otherScoresHtml()}`;
  $('breakPanel').classList.add('show');
}
export function hideBreak() { $('breakPanel').classList.remove('show'); }

// ---------------------------------------------------------------- player card
export function showPlayerCard(id, T, x, y) {
  const info = S.info.get(id);
  const card = $('playerCard');
  if (!info) { card.classList.remove('show'); return; }
  const r = ratingsAt(T).get(id);
  const ps = playerStatsAt(id, T);
  const mins = Math.round(minutesPlayed(id, T));
  const team = teamOf(info.team);
  const c = cardsAt(id, T);
  card.innerHTML = `${r && mins >= 8 ? `<span class="rating" style="background:${ratingColour(r)}">${r.toFixed(1)}</span>` : ''}
    <h4>${esc(info.jersey)} · ${esc(info.name)}${c.red ? icons.card('#e5383b') : c.yellow ? icons.card('#f5c542') : ''}</h4>
    <div class="pos">${esc(info.posName || info.pos || '')} · ${esc(team.short)} · ${mins}'</div>
    <dl>
      <dt>Touches</dt><dd>${ps.touches}</dd><dt>Passes</dt><dd>${ps.passOk}/${ps.passes}</dd>
      <dt>Shots</dt><dd>${ps.onTarget}/${ps.shots}</dd><dt>xG</dt><dd>${ps.xg.toFixed(2)}</dd>
      <dt>Goals</dt><dd>${ps.goals}</dd><dt>Assists</dt><dd>${ps.assists}</dd>
      <dt>Key passes</dt><dd>${ps.keyPasses}</dd><dt>Tackles</dt><dd>${ps.tackles}</dd>
      <dt>Intercepts</dt><dd>${ps.interceptions}</dd><dt>Clearances</dt><dd>${ps.clearances}</dd>
      <dt>Fouls</dt><dd>${ps.fouls}</dd><dt>Saves</dt><dd>${ps.saves}</dd>
    </dl>`;
  const stage = $('stage').getBoundingClientRect();
  card.style.left = clamp(x - stage.left + 14, 8, stage.width - 270) + 'px';
  card.style.top = clamp(y - stage.top + 14, 8, stage.height - 230) + 'px';
  card.classList.add('show');
}
export function hidePlayerCard() { $('playerCard').classList.remove('show'); }

// ---------------------------------------------------------------- side panels
let sideStamp = 0;
export function setTab(tab) {
  setSetting('sidebarTab', tab);
  for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.panel')) p.classList.toggle('on', p.id === `panel-${tab}`);
  sideStamp = 0;
}

export function renderSide(T, force = false) {
  if (!S.home) return;
  const now = performance.now();
  if (!force && now - sideStamp < 600) return;
  sideStamp = now;
  const tab = settings.sidebarTab;
  if (tab === 'stats') renderStats(T);
  else if (tab === 'ratings') renderRatings(T);
  else if (tab === 'lineups') renderLineups(T);
  else if (tab === 'analysis') renderAnalysis(T);
  else if (tab === 'feed') renderFeed(T);
}

function renderStats(T) {
  const st = statsAt(T);
  const h = st[S.home.id], a = st[S.away.id];
  const poss = h.passes + a.passes ? Math.round((h.passes / (h.passes + a.passes)) * 100) : 50;
  const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : 0);
  const rows = [
    ['Possession', poss, 100 - poss, '%'], ['Shots', h.shots, a.shots], ['On target', h.onTarget, a.onTarget],
    ['xG', +h.xg.toFixed(2), +a.xg.toFixed(2)], ['Corners', h.corners, a.corners], ['Fouls', h.fouls, a.fouls],
    ['Offsides', h.offsides, a.offsides], ['Yellow cards', h.yellows, a.yellows], ['Red cards', h.reds, a.reds],
    ['Passes', h.passes, a.passes], ['Pass accuracy', pct(h.passOk, h.passes), pct(a.passOk, a.passes), '%'],
    ['Saves', h.saves, a.saves], ['Tackles', h.tackles, a.tackles],
  ];
  const icon = { goal: icons.ball, yellow: icons.card('#f5c542'), red: icons.card('#e5383b'), sub: icons.sub, var: icons.var };
  const events = eventsAt(T);
  const eventsHtml = events.length
    ? `<div class="evlist">${events.map((e) => `<div class="evrow ${e.team === S.away.id ? 'away' : ''}" ${e.team ? `style="--tc:${teamOf(e.team).kitColor}"` : ''}>
        <span class="m">${esc(e.min || '')}</span><span class="i">${icon[e.kind]}</span><span>${esc(e.text)}</span></div>`).join('')}</div>`
    : '';
  $('panel-stats').innerHTML = eventsHtml + `<div class="stat-head"><span style="color:${S.home.kitColor}">${esc(S.home.short)}</span><span style="color:${S.away.kitColor}">${esc(S.away.short)}</span></div>` +
    rows.map(([l, x, y, u = '']) => {
      const tot = x + y || 1;
      return `<div class="stat"><span>${x}${u}</span><span class="lbl">${l}</span><span class="r">${y}${u}</span>
        <div class="bar"><span style="width:${(x / tot) * 100}%;background:${S.home.kitColor}"></span><span style="width:${(y / tot) * 100}%;background:${S.away.kitColor}"></span></div></div>`;
    }).join('') + `<div class="an-legend">Stats as of the moment on screen. Possession is each side's share of passes.</div>`;
}

const POS_ORDER = (p) => (p.pos === 'G' ? 0 : /^(CD|SW|LB|RB|D|LWB|RWB)/.test(p.pos || '') ? 1 : /^(DM|LM|RM|CM|M)/.test(p.pos || '') ? 2 : /^(AM|LW|RW)/.test(p.pos || '') ? 3 : 4);

function playerRows(team, T, ratings) {
  const onPitch = new Set(activeIds(team.id, T));
  const played = team.players.filter((p) => p.starter || S.subs.some((s) => s.on === p.id && s.t <= T));
  played.sort((a, b) => (onPitch.has(b.id) - onPitch.has(a.id)) || POS_ORDER(a) - POS_ORDER(b) || a.place - b.place);
  return played.map((p) => {
    const r = ratings.get(p.id);
    const mins = minutesPlayed(p.id, T);
    const goals = S.goals.filter((g) => g.scorer === p.id && g.t <= T && !g.og).length;
    const assists = S.goals.filter((g) => g.assist === p.id && g.t <= T).length;
    const c = cardsAt(p.id, T);
    const subOn = S.subs.find((s) => s.on === p.id && s.t <= T);
    const subOff = S.subs.find((s) => s.off === p.id && s.t <= T);
    const marks = icons.ball.repeat(goals) + (assists ? `<span title="Assists">A${assists > 1 ? assists : ''}</span>` : '') +
      (c.yellow ? icons.card('#f5c542') : '') + (c.red ? icons.card('#e5383b') : '') +
      (subOn ? `<span class="on">${icons.up}</span>` : '') + (subOff ? `<span class="off">${icons.down}</span>` : '');
    return `<div class="rt-row ${onPitch.has(p.id) ? '' : 'out'} ${S.selected === p.id ? 'sel' : ''}" data-player="${p.id}">
      <span class="no">${esc(p.jersey)}</span><span>${esc(p.short)}</span><span class="icons">${marks}</span>
      <span class="rt" style="${r && mins >= 8 ? `background:${ratingColour(r)}` : 'color:var(--muted)'}">${r && mins >= 8 ? r.toFixed(1) : '–'}</span></div>`;
  }).join('');
}

function renderRatings(T) {
  const ratings = ratingsAt(T);
  $('panel-ratings').innerHTML = [S.home, S.away].map((t) => `<div class="rt-team"><h4><i style="background:${t.kitColor}"></i>${esc(t.name)}</h4>${playerRows(t, T, ratings)}</div>`).join('') +
    `<div class="an-legend">Ratings are estimated from the event data (touches, passes, chances, defending, goals for and against), on Football Manager's 1–10 scale.</div>`;
}

function renderLineups(T) {
  const el = $('panel-lineups');
  if (!el.querySelector('canvas')) el.innerHTML = `<canvas class="lu-pitch" id="luCanvas"></canvas><div id="luBody"></div>`;
  const bases = basePositions(T);
  drawMiniPitch($('luCanvas'), (g, X, Y, s) => {
    for (const team of [S.home, S.away]) {
      for (const id of activeIds(team.id, T)) {
        const b = bases.get(id);
        const info = S.info.get(id);
        if (!b || !info) continue;
        const a = teamToAbs(team.id, 1, b.x, b.y);
        g.beginPath(); g.arc(X(a.x), Y(a.y), 7, 0, Math.PI * 2);
        g.fillStyle = info.gk ? team.gkColor : team.kitColor; g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke();
        g.fillStyle = info.gk ? team.gkText : team.textColor;
        g.font = '700 8px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(info.jersey ?? '', X(a.x), Y(a.y) + 0.5);
      }
    }
  });
  const ratings = ratingsAt(T);
  const bench = (team) => team.players.filter((p) => !p.starter && !S.subs.some((s) => s.on === p.id && s.t <= T))
    .map((p) => `${esc(p.jersey)} ${esc(p.short)}`).join(', ');
  const m = S.match;
  $('luBody').innerHTML = `<div class="lu-meta">Average positions so far (${esc(S.home.short)} attacking right).
      ${m.venue ? `<br>${esc(m.venue)}` : ''}${m.referee ? ` · Referee ${esc(m.referee)}` : ''}${m.attendance ? ` · ${Number(m.attendance).toLocaleString()} crowd` : ''}</div>` +
    [S.home, S.away].map((t) => `<div class="rt-team"><h4><i style="background:${t.kitColor}"></i>${esc(t.name)} · ${esc(t.formation || '')}</h4>${playerRows(t, T, ratings)}
      <div class="an-legend">Bench: ${bench(t) || '–'}</div></div>`).join('');
}

function renderAnalysis(T) {
  const kind = anKind;
  const teamSel = anTeam;
  const end = lastAt(S.plays, T);
  const plays = S.plays.slice(0, end + 1);
  const wantTeam = (tm) => teamSel === 'both' || teamSel === tm || teamSel === 'player';
  const wantPlay = (p) => (teamSel === 'player' ? p.pl[0]?.id === S.selected : wantTeam(p.tm));
  // Normalise so the home side attacks right and the away side attacks left.
  const abs = (tm, x, y) => teamToAbs(tm, 1, x, y);
  let legend = '';
  if (kind === 'xgflow') return renderXgFlow(plays, T);
  drawMiniPitch($('anCanvas'), (g, X, Y, s) => {
    if (kind === 'zones') {
      // Action zones: share of each side's touches down its left, centre and right.
      const teams = [S.home, S.away].filter((t) => teamSel === 'both' || teamSel === t.id || teamSel === 'player');
      for (const team of teams) {
        const lanes = [0, 0, 0];
        for (const p of plays) {
          if (p.x === null || p.tm !== team.id || !THREAT.test(p.ty)) continue;
          lanes[p.y < 33.3 ? 0 : p.y < 66.7 ? 1 : 2]++;
        }
        const tot = lanes[0] + lanes[1] + lanes[2] || 1;
        lanes.forEach((n, i) => {
          const y0 = i * 33.3, y1 = (i + 1) * 33.3;
          const a = abs(team.id, 50, y0), b = abs(team.id, 100, y1);
          const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
          const share = n / tot;
          g.fillStyle = team.kitColor;
          g.globalAlpha = 0.15 + share * 0.7;
          g.fillRect(X(x), Y(y), w * s, h * s);
          g.globalAlpha = 1;
          g.fillStyle = '#fff';
          g.font = '700 15px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(`${Math.round(share * 100)}%`, X(x + w / 2), Y(y + h / 2));
        });
      }
      legend = 'Share of each side\'s play down its left, centre and right (shown in the half each side attacks).';
      return;
    }
    if (kind === 'shots') {
      let n = 0, xg = 0;
      for (const p of plays) {
        if (!SHOT.test(p.ty) || p.x === null || !wantPlay(p)) continue;
        n++; xg += p.xg || 0;
        const a = abs(p.tm, p.x, p.y);
        const r = 3 + Math.sqrt(p.xg || 0.02) * 14;
        const goal = isGoal(p);
        if (goal) {
          const b = abs(p.tm, 100, p.y2 ?? 50);
          g.strokeStyle = 'rgba(255,224,102,.7)'; g.lineWidth = 1.2;
          g.beginPath(); g.moveTo(X(a.x), Y(a.y)); g.lineTo(X(b.x), Y(b.y)); g.stroke();
        }
        g.beginPath(); g.arc(X(a.x), Y(a.y), r, 0, Math.PI * 2);
        const col = teamOf(p.tm).kitColor;
        g.fillStyle = goal ? '#ffe066' : p.ty === 'shot-on-target' ? col : 'transparent';
        g.fill();
        g.strokeStyle = goal ? '#fff' : col === '#ffffff' ? '#ddd' : col; g.lineWidth = 1.6; g.stroke();
      }
      legend = `${n} shots · ${xg.toFixed(2)} xG. Size is xG; filled is on target; gold is a goal.`;
    } else if (kind === 'passes') {
      const from = teamSel === 'player' ? -Infinity : T - 15 * 60000;
      let ok = 0, n = 0;
      for (const p of plays) {
        if ((p.ty !== 'pass' && p.ty !== 'cross') || p.x2 === null || p.t < from || !wantPlay(p)) continue;
        n++; if (p._ok) ok++;
        const a = abs(p.tm, p.x, p.y), b = abs(p.tm, p.x2, p.y2);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        g.strokeStyle = !p._ok ? 'rgba(255,110,110,.6)' : len < 15 ? 'rgba(120,230,160,.6)' : len < 30 ? 'rgba(110,180,255,.65)' : 'rgba(205,140,255,.7)';
        g.lineWidth = 1;
        g.setLineDash(p._ok ? [] : [3, 3]);
        g.beginPath(); g.moveTo(X(a.x), Y(a.y)); g.lineTo(X(b.x), Y(b.y)); g.stroke();
        g.setLineDash([]);
        g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(X(b.x), Y(b.y), 1.6, 0, Math.PI * 2); g.fill();
      }
      legend = `${ok}/${n} passes completed${teamSel === 'player' ? '' : ' in the last 15 minutes'}. Green short, blue medium, purple long; red dashed didn't reach a teammate.`;
    } else if (kind === 'heat') {
      const cols = 21, rows = 14;
      const grid = new Float32Array(cols * rows);
      let max = 0;
      for (const p of plays) {
        if (p.x === null || !p.tm || !wantPlay(p) || ['out', 'corner-awarded', 'offside'].includes(p.ty)) continue;
        const a = abs(p.tm, p.x, p.y);
        const cx = clamp(Math.floor((a.x / PW) * cols), 0, cols - 1), cy = clamp(Math.floor((a.y / PH) * rows), 0, rows - 1);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
          const v = (grid[y * cols + x] += dx || dy ? 0.4 : 1);
          if (v > max) max = v;
        }
      }
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const v = grid[y * cols + x] / (max || 1);
        if (v < 0.05) continue;
        g.fillStyle = `hsla(${60 - v * 60}, 95%, 55%, ${0.15 + v * 0.6})`;
        g.fillRect(X((x * PW) / cols), Y((y * PH) / rows), (PW / cols) * s + 0.5, (PH / rows) * s + 0.5);
      }
      legend = 'Where the ball was touched (home side attacking right).';
    } else {
      const sums = new Map();
      for (const p of plays) {
        const id = p.pl[0]?.id;
        if (p.x === null || !id || !S.info.has(id) || ['corner-awarded', 'offside', 'assist', 'assists-shot'].includes(p.ty)) continue;
        const info = S.info.get(id);
        if (!wantTeam(info.team)) continue;
        if (teamSel === 'player' && id !== S.selected) continue;
        let x = p.x, y = p.y;
        if (info.team !== p.tm) { x = 100 - x; y = 100 - y; }
        const e = sums.get(id) || { x: 0, y: 0, n: 0 };
        e.x += x; e.y += y; e.n++;
        sums.set(id, e);
      }
      for (const [id, e] of sums) {
        const info = S.info.get(id);
        const team = teamOf(info.team);
        const a = abs(info.team, e.x / e.n, e.y / e.n);
        const r = 5 + Math.sqrt(e.n) * 0.9;
        g.beginPath(); g.arc(X(a.x), Y(a.y), r, 0, Math.PI * 2);
        g.fillStyle = info.gk ? team.gkColor : team.kitColor; g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke();
        g.fillStyle = info.gk ? team.gkText : team.textColor;
        g.font = '700 8px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(info.jersey ?? '', X(a.x), Y(a.y) + 0.5);
      }
      legend = 'Average position of every touch so far. Bigger means more touches.';
    }
  });
  $('anLegend').textContent = teamSel === 'player' && !S.selected ? 'Click a player on the pitch to select them.' : legend;
}

const THREAT = /^(pass|cross|take-on|ball-touch|shot|goal(?!-kick)|free-kick|corner-kick|dispossessed)/;

// Cumulative xG for both sides over the match, with goals marked.
function renderXgFlow(plays, T) {
  const c = $('anCanvas');
  const g = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  c.width = W * dpr; c.height = H * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0f1714'; g.fillRect(0, 0, W, H);
  const minute = (p) => (p.c ?? 0) / 60;
  const last = plays[plays.length - 1];
  const maxMin = Math.max(90, last ? minute(last) + 1 : 90);
  const series = { [S.home.id]: [[0, 0]], [S.away.id]: [[0, 0]] };
  const tot = { [S.home.id]: 0, [S.away.id]: 0 };
  const goals = [];
  for (const p of plays) {
    if (!SHOT.test(p.ty) || !series[p.tm]) continue;
    series[p.tm].push([minute(p), tot[p.tm]]);
    tot[p.tm] += p.xg || 0;
    series[p.tm].push([minute(p), tot[p.tm]]);
    if (isGoal(p)) goals.push([minute(p), tot[p.tm], p.tm]);
  }
  for (const id of Object.keys(series)) series[id].push([last ? minute(last) : 0, tot[id]]);
  const maxXg = Math.max(1, tot[S.home.id], tot[S.away.id]) * 1.15;
  const pad = { l: 28, r: 10, t: 12, b: 20 };
  const X = (m) => pad.l + (m / maxMin) * (W - pad.l - pad.r);
  const Y = (v) => H - pad.b - (v / maxXg) * (H - pad.t - pad.b);
  g.strokeStyle = 'rgba(255,255,255,.08)'; g.fillStyle = 'rgba(255,255,255,.45)'; g.font = '10px system-ui';
  for (let v = 0; v <= maxXg; v += maxXg > 3 ? 1 : 0.5) {
    g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(W - pad.r, Y(v)); g.stroke();
    g.textAlign = 'right'; g.fillText(v.toFixed(1), pad.l - 4, Y(v) + 3);
  }
  g.textAlign = 'center';
  for (const m of [0, 15, 30, 45, 60, 75, 90]) g.fillText(`${m}'`, X(m), H - 6);
  for (const team of [S.home, S.away]) {
    g.strokeStyle = team.kitColor === '#ffffff' ? '#ddd' : team.kitColor;
    g.lineWidth = 2;
    g.beginPath();
    series[team.id].forEach(([m, v], i) => (i ? g.lineTo(X(m), Y(v)) : g.moveTo(X(m), Y(v))));
    g.stroke();
  }
  g.font = '12px system-ui';
  for (const [m, v] of goals) drawBallIcon(g, X(m), Y(v) - 8, 5);
  $('anLegend').textContent = `xG: ${S.home.short} ${tot[S.home.id].toFixed(2)}, ${S.away.short} ${tot[S.away.id].toFixed(2)}. Each step is a shot; the step's height is its chance of going in.`;
}

let feedCount = -1;
function renderFeed(T) {
  const items = [...(S.match?.commentary || [])].sort((x, y) => x.seq - y.seq);
  let known = -Infinity;
  const visible = [];
  for (const c of items) {
    if (c.t) known = c.t;
    if ((c.t ?? known) <= T) visible.push(c);
  }
  if (visible.length === feedCount && $('panel-feed').childElementCount) return;
  const fresh = feedCount >= 0 && visible.length > feedCount && visible.length - feedCount < 4;
  feedCount = visible.length;
  $('panel-feed').innerHTML = visible.reverse().map((c, idx) => {
    const cls = /^goal/i.test(c.text || '') ? 'goal' : /card/.test(c.type || '') ? 'card' : '';
    return `<div class="ev ${cls} ${fresh && idx === 0 ? 'new' : ''}"><span class="m">${esc(c.clock || '')}</span><span>${esc(c.text || '')}</span></div>`;
  }).join('');
}
export function resetFeed() { feedCount = -1; }

// ---------------------------------------------------------------- momentum
export function renderMomentum(T) {
  const c = $('momentum');
  const g = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!S.momentum.length) return;
  const st = S.plays[lastAt(S.plays, T)];
  const nowMin = st?.c != null ? st.c / 60 : 0;
  const maxMin = Math.max(94, S.momentum.length);
  const pad = 12;
  const X = (m) => pad + (m / maxMin) * (W - pad * 2);
  const mid = H / 2;
  const peak = Math.max(6, ...S.momentum.map((b) => Math.abs(b.v)));
  g.fillStyle = 'rgba(255,255,255,.06)';
  g.fillRect(pad, mid - 0.5, W - pad * 2, 1);
  const bw = Math.max(1.5, (W - pad * 2) / maxMin - 1);
  for (const b of S.momentum) {
    if (b.m > nowMin + 0.01 || b.t > T) break;
    const h = (Math.abs(b.v) / peak) * (mid - 6);
    g.fillStyle = b.v >= 0 ? S.home.kitColor : S.away.kitColor;
    g.globalAlpha = 0.85;
    if (b.v >= 0) g.fillRect(X(b.m), mid - h, bw, h);
    else g.fillRect(X(b.m), mid, bw, h);
  }
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(255,255,255,.25)';
  g.fillRect(X(45), 4, 1, H - 8);
  g.font = '11px system-ui';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const goal of S.goals) {
    if (goal.t > T) continue;
    const m = goal.play.c / 60;
    drawBallIcon(g, X(m), goal.team === S.home.id ? 8 : H - 8, 5, '#fff');
  }
  g.fillStyle = '#ffe066';
  g.fillRect(X(nowMin), 2, 2, H - 4);
  g.fillStyle = 'rgba(255,255,255,.4)';
  g.textAlign = 'left';
  g.fillText('Momentum', pad, 9);
}

// ---------------------------------------------------------------- timeline markers
// Timeline icons above the scrubber. Clicking one jumps to just before it.
// With spoilers hidden, only incidents already reached are shown.
let markerKey = '';
export function buildMarkers(T = Infinity, force = false) {
  const el = $('markers');
  const span = S.latestT - S.firstT || 1;
  const list = S.markers.filter((m) => !settings.hideScores || m.t <= T || m.kind === 'period');
  const mode = settings.highlights;
  const windows = mode !== 'full' && mode !== 'commentary' ? S.windows[mode] || [] : [];
  const key = `${S.sig}:${list.length}:${Math.round(span / 60000)}:${mode}:${windows.length}:${windows[0]?.from}`;
  if (key === markerKey && !force) return;
  markerKey = key;
  // Shade the stretches the current highlights mode will play.
  const bands = windows.map((w) => {
    const left = ((w.from - S.firstT) / span) * 100;
    const width = Math.max(0.4, ((w.to - w.from) / span) * 100);
    return `<span class="band" style="left:${left}%;width:${width}%"></span>`;
  }).join('');
  $('timelineBands').innerHTML = bands;
  el.innerHTML = list.map((m) => {
    const left = ((m.t - S.firstT) / span) * 100;
    if (left < 0 || left > 100) return '';
    const col = m.team ? teamOf(m.team).kitColor : '#888';
    const attrs = `style="left:${left}%;${m.kind === 'sub' ? `color:${col}` : ''}" title="${esc(m.label)}" data-t="${m.t - (m.kind === 'goal' ? 14000 : 6000)}"`;
    if (m.kind === 'goal') return `<span class="mk" ${attrs}>${icons.ball}</span>`;
    if (m.kind === 'yellow' || m.kind === 'red') return `<span class="mk card" ${attrs.replace('style="', `style="background:${m.kind === 'red' ? '#e5383b' : '#f5c542'};`)}></span>`;
    if (m.kind === 'sub') return `<span class="mk sub" ${attrs}>${icons.sub}</span>`;
    return `<span class="mk period" style="left:${left}%" title="${esc(m.label)}"></span>`;
  }).join('');
}

// ---------------------------------------------------------------- fixtures + scores
const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const fmtTime = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function fixtureRow(f, cls) {
  const d = new Date(f.date);
  const live = f.state === 'in';
  const hidden = settings.hideScores && f.state === 'post';
  const score = f.state === 'pre' ? fmtTime(d) : hidden ? 'v' : `${f.home?.score ?? 0}–${f.away?.score ?? 0}`;
  const st = live ? f.detail || 'LIVE' : f.state === 'post' ? 'FT' : '';
  const cap = f.captured === 'full' ? `<span class="cap" title="In the saved archive">${icons.dot}</span>` : '';
  return `<div class="${cls} ${f.id === S.event ? 'cur' : ''}" data-event="${f.id}">
    <span class="h">${esc(f.home?.short || '')}</span><span class="s">${esc(score)}</span><span>${esc(f.away?.short || '')}</span>
    <span class="st ${live ? 'live' : ''}">${esc(st)}${cap}</span></div>`;
}

export function renderFixtures(list, total = list.length, label = '') {
  let day = '';
  let html = '';
  for (const f of list) {
    const d = fmtDay(new Date(f.date));
    if (d !== day) { html += `<div class="fx-day" data-day="${new Date(f.date).toDateString()}">${d}</div>`; day = d; }
    html += fixtureRow(f, 'fx-row');
  }
  $('fixturesBody').innerHTML = html || `<div class="fx-empty">No fixtures match ${esc(label.toLowerCase())}.</div>`;
  const done = list.filter((f) => f.state === 'post').length;
  const saved = list.filter((f) => f.captured === 'full').length;
  const head = list.length === total ? `All ${total} fixtures` : `${list.length} of ${total} fixtures`;
  $('captureInfo').innerHTML = `${head} · ${done} played, all replayable · <span class="cap">${icons.dot}</span> ${saved} in the saved archive`;
}

// Scroll to the match on screen, else today, else the next day with games.
export function scrollFixturesToToday() {
  const body = $('fixturesBody');
  const cur = body.querySelector('.fx-row.cur');
  if (cur) return cur.scrollIntoView({ block: 'center' });
  const today = new Date(new Date().toDateString());
  const day = [...body.querySelectorAll('.fx-day')].find((d) => new Date(d.dataset.day) >= today);
  if (day) day.scrollIntoView({ block: 'start' });
}

let lastScores = [];
export function renderScores(list, table) {
  lastScores = list || [];
  const scores = list?.length ? `<div class="sc-day">Today</div>` + list.map((f) => fixtureRow(f, 'sc-row')).join('') : '<div class="an-legend">No Premier League games today.</div>';
  const playing = new Set([S.home?.id, S.away?.id]);
  const tableHtml = table?.length ? `<div class="sc-day">Live table</div><table class="ltable"><thead><tr><th></th><th></th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>${
    table.map((r) => `<tr class="${playing.has(r.id) ? 'cur' : ''}"><td>${r.pos}${r.move ? `<span class="${r.move > 0 ? 'up' : 'down'}">${r.move > 0 ? icons.up : icons.down}</span>` : ''}</td><td>${esc(r.short)}${r.live ? ` <span class="lv" title="Playing now">${icons.dot}</span>` : ''}</td><td>${r.p}</td><td>${r.gd > 0 ? '+' : ''}${r.gd}</td><td><b>${r.pts}</b></td></tr>`).join('')
  }</tbody></table><div class="an-legend">Live games count as they stand. The arrows show movement since today's games started.</div>` : '';
  $('panel-scores').innerHTML = scores + tableHtml;
}

function otherScoresHtml() {
  const others = lastScores.filter((f) => f.id !== S.event && f.state !== 'pre');
  if (!others.length) return '';
  return `<div class="others"><h3>Other scores</h3>${others.map((f) => `<div>${esc(f.home?.short)} ${f.home?.score ?? 0}–${f.away?.score ?? 0} ${esc(f.away?.short)} <span>${esc(f.state === 'in' ? f.detail : 'FT')}</span></div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- settings drawer
const SETTINGS = [
  ['Players', [
    ['names', 'Player names', 'select', [['all', 'All players'], ['carrier', 'Ball carrier and selected'], ['off', 'Off']], 'Ctrl or Alt-click players to keep their names on'],
    ['numbers', 'Shirt numbers', 'check'],
    ['directions', 'Facing arrows', 'check'],
    ['ratings', 'Ratings on markers', 'check', null, 'Estimated from the event data'],
    ['condition', 'Condition bars', 'check', null, 'Estimated from minutes played'],
    ['cards', 'Card icons', 'check'],
    ['markerSize', 'Marker size', 'range', [0.7, 1.6, 0.1]],
  ]],
  ['Camera and pitch', [
    ['camera', 'Camera', 'select', [['full', 'Full pitch'], ['follow', 'Follow the ball']]],
    ['zoom', 'Follow camera zoom', 'range', [1.4, 3.2, 0.1]],
    ['trail', 'Ball trail', 'check'],
    ['passLines', 'Pass and shot lines', 'check'],
    ['stripes', 'Pitch stripes', 'check'],
  ]],
  ['Match', [
    ['highlights', 'Highlights', 'select', [['full', 'Full match'], ['custom', 'My highlights'], ['comprehensive', 'Comprehensive'], ['extended', 'Extended'], ['key', 'Key'], ['commentary', 'Commentary only']]],
    ['myHighlightsLink', 'My highlights', 'link', 'hlDrawer'],
    ['goalReplays', 'Replay goals', 'check'],
    ['replaySpeed', 'Replay speed', 'range', [0.25, 1, 0.05]],
    ['celebrations', 'Goal celebrations', 'check'],
    ['hideScores', 'Hide results', 'check', null, 'No spoilers in the fixtures list, scores or timeline'],
  ]],
  ['Commentary', [
    ['plainCommentary', 'Plain commentary colours', 'check', null, 'White on black instead of team colours'],
    ['flashGoals', 'Flash commentary on goals', 'check'],
  ]],
  ['Sound', [
    ['sound', 'Crowd and whistle', 'check', null, 'The crowd lifts as play nears goal and roars for goals'],
    ['volume', 'Volume', 'range', [0, 1, 0.05]],
  ]],
  ['Alerts', [
    ['alerts', 'Goal alerts', 'check', null, 'Goals, red cards and full time in this match, and goals in other live games'],
  ]],
];

const settingSelects = new Map();
export const rangeFill = (el) => el.style.setProperty('--pct', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);

export function buildSettings() {
  $('settingsBody').innerHTML = SETTINGS.map(([group, items]) => `<div class="set-group"><h3>${group}</h3>${items.map(([key, label, kind, opts, hint]) => {
    const id = `set-${key}`;
    let control;
    if (kind === 'link') {
      return `<div class="set"><label>${label}<small id="${id}-summary"></small></label><button type="button" class="cb small" data-open="${opts}">Change</button></div>`;
    }
    if (kind === 'check') control = `<input type="checkbox" class="tg" role="switch" id="${id}" ${settings[key] ? 'checked' : ''}>`;
    else if (kind === 'select') control = `<div id="${id}"></div>`;
    else control = `<input type="range" id="${id}" min="${opts[0]}" max="${opts[1]}" step="${opts[2]}" value="${settings[key]}">`;
    return `<div class="set"><label for="${id}">${label}${hint ? `<small>${hint}</small>` : ''}</label>${control}</div>`;
  }).join('')}</div>`).join('') +
    `<div class="set-group"><h3>Keyboard</h3><div class="keys">
      <kbd>Space</kbd> pause · <kbd>Left</kbd> <kbd>Right</kbd> 30 seconds · <kbd>R</kbd> replay · <kbd>K</kbd> skip ·
      <kbd>N</kbd> next highlight · <kbd>E</kbd> result · <kbd>L</kbd> latest · <kbd>F</kbd> fixtures · <kbd>O</kbd> settings ·
      <kbd>S</kbd> sound · <kbd>C</kbd> camera · <kbd>H</kbd> my highlights · <kbd>1</kbd>–<kbd>6</kbd> highlight modes</div></div>`;
  for (const [, items] of SETTINGS) {
    for (const [key, , kind, opts] of items) {
      if (kind === 'link') continue;
      const el = $(`set-${key}`);
      if (kind === 'select') {
        const sel = createSelect({ options: opts.map(([value, label]) => ({ value, label })), value: settings[key], onChange: (v) => setSetting(key, v), align: 'right' });
        el.replaceWith(sel.root);
        settingSelects.set(key, sel);
        continue;
      }
      if (kind === 'range') rangeFill(el);
      el.addEventListener('input', () => {
        if (kind === 'range') rangeFill(el);
        setSetting(key, kind === 'check' ? el.checked : kind === 'range' ? Number(el.value) : el.value);
      });
    }
  }
}

export function syncSettingsUI() {
  for (const [, items] of SETTINGS) {
    for (const [key, , kind] of items) {
      if (kind === 'link') { const s = $(`set-${key}-summary`); if (s) s.textContent = hlSummary(); continue; }
      if (kind === 'select') { const s = settingSelects.get(key); if (s && s.value !== settings[key]) s.value = settings[key]; continue; }
      const el = $(`set-${key}`);
      if (!el) continue;
      if (kind === 'check') el.checked = !!settings[key];
      else { el.value = settings[key]; rangeFill(el); }
    }
  }
  setIcon($('btnSound').querySelector('[data-icon]'), settings.sound ? 'soundOn' : 'soundOff');
  $('btnSound').setAttribute('aria-pressed', String(!!settings.sound));
  $('btnAlerts').setAttribute('aria-pressed', String(!!settings.alerts));
  setIcon($('btnAlerts').querySelector('[data-icon]'), settings.alerts ? 'bellOn' : 'bell');
}
