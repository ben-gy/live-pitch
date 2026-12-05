// Live Pitch server: proxies ESPN's public soccer feeds, trims them to what the
// match view needs, and archives every Premier League match to disk so finished
// games replay instantly (and survive ESPN dropping them).

import http from 'node:http';
import { readFile, writeFile, mkdir, readdir, rename } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./public/', import.meta.url));
const DATA = process.env.DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
const MATCHES = join(DATA, 'matches');
const PORT = Number(process.env.PORT || 4610);
const LEAGUE = process.env.LEAGUE || 'eng.1';
const SEASON = Number(process.env.SEASON || 2026); // 2026-27
const SITE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;
const CORE = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${LEAGUE}`;
const CAPTURE = process.env.CAPTURE !== '0';

await mkdir(MATCHES, { recursive: true });

// ---------------------------------------------------------------- fetching
const cache = new Map();
function getJSON(url, ttl = 8000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fetch(url, { headers: { 'user-agent': 'live-pitch/0.2' } }).then(async (r) => {
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    return r.json();
  });
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

const idFromRef = (ref, kind) => ref?.match(new RegExp(`/${kind}/(\\d+)`))?.[1] ?? null;
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

// ---------------------------------------------------------------- archive
const archivePath = (id) => join(MATCHES, `${id}.json.gz`);
const archiveIndex = new Map(); // id -> { final, capturedAt }

async function loadArchiveIndex() {
  for (const f of await readdir(MATCHES)) {
    const id = f.match(/^(\d+)\.json\.gz$/)?.[1];
    if (!id) continue;
    try {
      const rec = await readArchive(id);
      archiveIndex.set(id, { final: !!rec.final, capturedAt: rec.capturedAt, plays: rec.plays.length });
    } catch (e) {
      console.warn('bad archive', f, e.message);
    }
  }
}

async function readArchive(id) {
  return JSON.parse(gunzipSync(await readFile(archivePath(id))).toString('utf8'));
}

async function writeArchive(id, match, plays) {
  const final = match.status.state === 'post' && plays.some((p) => p.ty === 'end-regular-time' || p.ty === 'full-time' || p.ty === 'end-extra-time');
  const rec = { id, final, capturedAt: Date.now(), match, plays };
  const tmp = `${archivePath(id)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, gzipSync(JSON.stringify(rec)));
  await rename(tmp, archivePath(id));
  archiveIndex.set(id, { final, capturedAt: rec.capturedAt, plays: plays.length });
  return rec;
}

// ---------------------------------------------------------------- shaping
function shapeFixture(e) {
  const c = e.competitions?.[0];
  const st = c?.status?.type || e.status?.type || {};
  const team = (t) => t && ({
    id: t.team?.id,
    name: t.team?.displayName,
    short: t.team?.shortDisplayName,
    abbr: t.team?.abbreviation,
    color: t.team?.color,
    alt: t.team?.alternateColor,
    logo: t.team?.logo,
    score: t.score ?? null,
    form: t.form || null,
  });
  const comps = c?.competitors || [];
  return {
    id: e.id,
    date: e.date,
    name: e.name,
    short: e.shortName,
    state: st.state,
    statusName: st.name,
    detail: st.shortDetail || st.detail,
    clock: c?.status?.displayClock,
    venue: c?.venue?.fullName || e.venue?.displayName || null,
    home: team(comps.find((t) => t.homeAway === 'home')),
    away: team(comps.find((t) => t.homeAway === 'away')),
  };
}

async function scoreboard() {
  const d = await getJSON(`${SITE}/scoreboard`, 20000);
  return (d.events || []).map(shapeFixture);
}

// Whole-season fixture list from monthly scoreboards.
const monthCache = new Map();
async function season() {
  const months = [
    ...[8, 9, 10, 11, 12].map((m) => `${SEASON}${String(m).padStart(2, '0')}`),
    ...[1, 2, 3, 4, 5].map((m) => `${SEASON + 1}${String(m).padStart(2, '0')}`),
  ];
  const now = new Date();
  const thisMonth = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const out = [];
  for (const ym of months) {
    const ttl = ym < thisMonth ? 6 * 3600e3 : ym === thisMonth ? 30e3 : 3600e3;
    const hit = monthCache.get(ym);
    let list = hit?.list;
    if (!hit || Date.now() - hit.at > ttl) {
      try {
        const d = await getJSON(`${SITE}/scoreboard?dates=${ym}&limit=200`, ttl);
        list = (d.events || []).map(shapeFixture);
        monthCache.set(ym, { at: Date.now(), list });
      } catch (e) {
        if (!list) throw e;
      }
    }
    out.push(...list);
  }
  const seen = new Set();
  return out
    .filter((f) => !seen.has(f.id) && seen.add(f.id))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((f) => ({ ...f, captured: archiveIndex.get(f.id)?.final ? 'full' : archiveIndex.has(f.id) ? 'partial' : null }));
}

// League table from every finished result plus games in progress as they stand.
// Movement compares with the table before today's games kicked off.
async function table() {
  const fixtures = await season();
  const build = (list) => {
    const rows = new Map();
    const row = (t) => {
      if (!rows.has(t.id)) rows.set(t.id, { id: t.id, name: t.name, short: t.short, abbr: t.abbr, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, live: false });
      return rows.get(t.id);
    };
    for (const f of fixtures) { if (f.home) row(f.home); if (f.away) row(f.away); }
    for (const f of list) {
      const h = row(f.home), a = row(f.away);
      const hs = Number(f.home.score || 0), as = Number(f.away.score || 0);
      h.p++; a.p++; h.gf += hs; h.ga += as; a.gf += as; a.ga += hs;
      if (hs > as) { h.w++; a.l++; } else if (hs < as) { a.w++; h.l++; } else { h.d++; a.d++; }
      if (f.state === 'in') { h.live = true; a.live = true; }
    }
    return [...rows.values()]
      .map((r) => ({ ...r, gd: r.gf - r.ga, pts: r.w * 3 + r.d }))
      .sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.name.localeCompare(y.name))
      .map((r, i) => ({ ...r, pos: i + 1 }));
  };
  const played = fixtures.filter((f) => f.state === 'post' || f.state === 'in');
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const before = new Map(build(played.filter((f) => Date.parse(f.date) < startOfDay.getTime())).map((r) => [r.id, r.pos]));
  return build(played).map((r) => ({ ...r, move: (before.get(r.id) ?? r.pos) - r.pos }));
}

function shapeMatch(event, d) {
  const comp = d.header?.competitions?.[0];
  const stats = Object.fromEntries(
    (d.boxscore?.teams || []).map((t) => [t.team.id, Object.fromEntries((t.statistics || []).map((s) => [s.name, s.displayValue]))]),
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
      kit: roster?.uniform?.color || null,
      score: c.score,
      formation: roster?.formation || null,
      stats: stats[c.team.id] || {},
      players: (roster?.roster || []).map((p) => ({
        id: p.athlete?.id,
        name: p.athlete?.displayName,
        short: p.athlete?.lastName || p.athlete?.shortName || p.athlete?.displayName,
        jersey: p.jersey,
        pos: p.position?.abbreviation,
        posName: p.position?.displayName,
        place: Number(p.formationPlace || 0),
        starter: !!p.starter,
        captain: !!p.captain,
        stats: Object.fromEntries((p.stats || []).map((s) => [s.name, s.value])),
      })),
    };
  });
  const st = comp?.status?.type || {};
  return {
    id: event,
    date: comp?.date || null,
    venue: d.gameInfo?.venue?.fullName || null,
    attendance: d.gameInfo?.attendance || null,
    referee: (d.gameInfo?.officials || []).find((o) => /referee/i.test(o.position?.name || o.position?.displayName || ''))?.displayName
      || d.gameInfo?.officials?.[0]?.displayName || null,
    status: {
      state: st.state,
      name: st.name,
      description: st.description,
      detail: st.shortDetail || st.detail,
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

function shapePlays(items) {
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
    gy: num(p.goalPositionY),
    gz: num(p.goalPositionZ),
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
    pen: !!p.penaltyKick,
  }));
}

async function fetchLive(event) {
  const [summary, first] = await Promise.all([
    getJSON(`${SITE}/summary?event=${event}`, 8000),
    getJSON(`${CORE}/events/${event}/competitions/${event}/plays?limit=1000&page=1`, 8000),
  ]);
  const pages = [first];
  for (let p = 2; p <= (first.pageCount || 1); p++) {
    pages.push(await getJSON(`${CORE}/events/${event}/competitions/${event}/plays?limit=1000&page=${p}`, 8000));
  }
  return { match: shapeMatch(event, summary), plays: shapePlays(pages.flatMap((p) => p.items || [])) };
}

// One record per match: archived if final, otherwise live (and snapshotted).
const lastSnapshot = new Map();
async function record(event) {
  if (archiveIndex.get(event)?.final) return readArchive(event);
  const live = await fetchLive(event);
  const state = live.match.status.state;
  if (state === 'post' && live.plays.length) return writeArchive(event, live.match, live.plays);
  if (state !== 'pre' && live.plays.length && Date.now() - (lastSnapshot.get(event) || 0) > 60000) {
    lastSnapshot.set(event, Date.now());
    writeArchive(event, live.match, live.plays).catch((e) => console.error('archive failed', event, e.message));
  }
  return { id: event, final: false, ...live };
}

// ---------------------------------------------------------------- background capture
async function captureTick() {
  try {
    for (const f of await scoreboard()) {
      if (f.state === 'in' || (f.state === 'post' && !archiveIndex.get(f.id)?.final)) await record(f.id);
    }
  } catch (e) {
    console.error('capture tick', e.message);
  }
}

let backfilling = false;
async function backfill() {
  if (backfilling) return;
  backfilling = true;
  try {
    const todo = (await season()).filter((f) => f.state === 'post' && !archiveIndex.get(f.id)?.final);
    if (todo.length) console.log(`backfill: ${todo.length} finished matches to capture`);
    for (const f of todo) {
      try {
        const rec = await record(f.id);
        console.log(`captured ${f.short} (${f.date.slice(0, 10)})${rec.final ? '' : ' (incomplete feed)'}`);
      } catch (e) {
        console.error('backfill', f.id, e.message);
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  } finally {
    backfilling = false;
  }
}

// ---------------------------------------------------------------- http
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
};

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
      if (url.pathname === '/api/season') return send(res, 200, await season());
      if (url.pathname === '/api/table') return send(res, 200, await table());
      if (url.pathname === '/api/capture') {
        const all = [...archiveIndex.values()];
        return send(res, 200, { final: all.filter((a) => a.final).length, partial: all.filter((a) => !a.final).length, backfilling });
      }
      if (!/^\d+$/.test(event || '')) return send(res, 400, { error: 'event id required' });
      if (url.pathname === '/api/record') return send(res, 200, { fetchedAt: Date.now(), ...(await record(event)) });
      return send(res, 404, { error: 'not found' });
    }
    const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) return send(res, 403, 'forbidden', 'text/plain');
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream');
  } catch (err) {
    if (err.code === 'ENOENT') return send(res, 404, 'not found', 'text/plain');
    console.error(err);
    send(res, 502, { error: String(err.message || err) });
  }
});

await loadArchiveIndex();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Live Pitch on http://127.0.0.1:${PORT} (${archiveIndex.size} matches archived)`);
  if (CAPTURE) {
    captureTick();
    setInterval(captureTick, 30000);
    setTimeout(backfill, 3000);
    setInterval(backfill, 3600e3);
  }
});
