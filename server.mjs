// Live Pitch: a small proxy over ESPN's public soccer feeds plus a static file server.
// The browser can't call ESPN's core API directly (no CORS), and we want to trim
// ~1 MB of play JSON down to what the match view needs.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./public/', import.meta.url));
const PORT = Number(process.env.PORT || 4610);
const LEAGUE = process.env.LEAGUE || 'eng.1';
const SITE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;
const CORE = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${LEAGUE}`;

const cache = new Map();

function getJSON(url, ttl = 8000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fetch(url, { headers: { 'user-agent': 'live-pitch/0.1' } }).then(async (r) => {
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    return r.json();
  });
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

const idFromRef = (ref, kind) => ref?.match(new RegExp(`/${kind}/(\\d+)`))?.[1] ?? null;
const num = (v) => (v === undefined || v === null || Number.isNaN(Number(v)) ? null : Number(v));

async function scoreboard() {
  const d = await getJSON(`${SITE}/scoreboard`, 20000);
  return (d.events || []).map((e) => {
    const c = e.competitions?.[0];
    return {
      id: e.id,
      name: e.name,
      short: e.shortName,
      date: e.date,
      state: c?.status?.type?.state,
      detail: c?.status?.type?.shortDetail,
      teams: (c?.competitors || []).map((t) => ({
        homeAway: t.homeAway,
        name: t.team?.displayName,
        abbr: t.team?.abbreviation,
        score: t.score,
      })),
    };
  });
}

async function match(event) {
  const d = await getJSON(`${SITE}/summary?event=${event}`, 8000);
  const comp = d.header?.competitions?.[0];
  const stats = Object.fromEntries(
    (d.boxscore?.teams || []).map((t) => [
      t.team.id,
      Object.fromEntries((t.statistics || []).map((s) => [s.name, s.displayValue])),
    ]),
  );
  const teams = (comp?.competitors || []).map((c) => {
    const roster = (d.rosters || []).find((r) => r.team?.id === c.team.id);
    const box = (d.boxscore?.teams || []).find((t) => t.team.id === c.team.id);
    return {
      id: c.team.id,
      homeAway: c.homeAway,
      name: c.team.displayName,
      short: c.team.shortDisplayName,
      abbr: c.team.abbreviation,
      color: box?.team?.color || c.team.color,
      alt: box?.team?.alternateColor || c.team.alternateColor,
      score: c.score,
      formation: roster?.formation || null,
      stats: stats[c.team.id] || {},
      players: (roster?.roster || []).map((p) => ({
        id: p.athlete?.id,
        name: p.athlete?.displayName,
        short: p.athlete?.lastName || p.athlete?.shortName || p.athlete?.displayName,
        jersey: p.jersey,
        pos: p.position?.abbreviation,
        place: Number(p.formationPlace || 0),
        starter: !!p.starter,
      })),
    };
  });
  return {
    id: event,
    name: d.header?.competitions?.[0]?.competitors?.map((c) => c.team.displayName).join(' v '),
    venue: d.gameInfo?.venue?.fullName,
    status: {
      state: comp?.status?.type?.state,
      detail: comp?.status?.type?.detail,
      clock: comp?.status?.displayClock,
      period: comp?.status?.period,
    },
    teams,
    commentary: (d.commentary || []).map((c) => ({
      seq: c.sequence,
      text: c.text,
      clock: c.time?.displayValue,
      t: c.play?.wallclock ? Date.parse(c.play.wallclock) : null,
      type: c.play?.type?.type || null,
      playId: c.play?.id || null,
    })),
  };
}

async function plays(event) {
  const base = `${CORE}/events/${event}/competitions/${event}/plays?limit=1000`;
  const first = await getJSON(`${base}&page=1`, 8000);
  const pages = [first];
  for (let p = 2; p <= (first.pageCount || 1); p++) pages.push(await getJSON(`${base}&page=${p}`, 8000));
  const items = pages.flatMap((p) => p.items || []);
  return items.map((p, i) => ({
    i,
    id: p.id,
    t: p.wallclock ? Date.parse(p.wallclock) : null,
    p: p.period?.number ?? null,
    c: num(p.clock?.value),
    ct: p.clock?.displayValue || '',
    ty: p.type?.type || '',
    tm: idFromRef(p.team?.$ref, 'teams'),
    x: num(p.fieldPositionX),
    y: num(p.fieldPositionY),
    x2: num(p.fieldPosition2X),
    y2: num(p.fieldPosition2Y),
    pl: (p.participants || []).map((q) => ({
      id: idFromRef(q.athlete?.$ref, 'athletes'),
      j: q.jersey ?? null,
      r: q.type || null,
      tm: idFromRef(q.team?.$ref, 'teams'),
    })),
    txt: p.text || '',
    hs: num(p.homeScore),
    as: num(p.awayScore),
    xg: num(p.expectedGoals),
    red: !!p.redCard,
    og: !!p.ownGoal,
  }));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const event = url.searchParams.get('event');
      if (url.pathname === '/api/scoreboard') return send(res, 200, await scoreboard());
      if (!/^\d+$/.test(event || '')) return send(res, 400, { error: 'event id required' });
      if (url.pathname === '/api/match') return send(res, 200, await match(event));
      if (url.pathname === '/api/plays') return send(res, 200, { fetchedAt: Date.now(), plays: await plays(event) });
      return send(res, 404, { error: 'not found' });
    }
    const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) return send(res, 403, 'forbidden', 'text/plain');
    const body = await readFile(file);
    send(res, 200, body, TYPES[extname(file)] || 'application/octet-stream');
  } catch (err) {
    if (err.code === 'ENOENT') return send(res, 404, 'not found', 'text/plain');
    console.error(err);
    send(res, 502, { error: String(err.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Live Pitch on http://127.0.0.1:${PORT}`));
