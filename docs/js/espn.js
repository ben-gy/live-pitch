// ESPN's public soccer feeds, fetched and trimmed to what the match view needs.
// Runs in the browser (ESPN sends Access-Control-Allow-Origin: *) and in Node
// (the capture script), so the same shaping is used for live play and archives.

export const LEAGUE = 'eng.1';
export const SEASON = 2026; // 2026-27
const SITE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;
const CORE = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${LEAGUE}`;

const cache = new Map();
export function getJSON(url, ttl = 8000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    return r.json();
  });
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

const idFromRef = (ref, kind) => ref?.match(new RegExp(`/${kind}/(\\d+)`))?.[1] ?? null;
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

// ---------------------------------------------------------------- fixtures
export function shapeFixture(e) {
  const c = e.competitions?.[0];
  const st = c?.status?.type || e.status?.type || {};
  const team = (t) => t && ({
    id: t.team?.id,
    name: t.team?.displayName,
    short: t.team?.shortDisplayName,
    abbr: t.team?.abbreviation,
    color: t.team?.color,
    alt: t.team?.alternateColor,
    score: t.score ?? null,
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
    home: team(comps.find((t) => t.homeAway === 'home')),
    away: team(comps.find((t) => t.homeAway === 'away')),
  };
}

export async function scoreboard() {
  const d = await getJSON(`${SITE}/scoreboard`, 20000);
  return (d.events || []).map(shapeFixture);
}

export function seasonMonths() {
  return [
    ...[8, 9, 10, 11, 12].map((m) => `${SEASON}${String(m).padStart(2, '0')}`),
    ...[1, 2, 3, 4, 5].map((m) => `${SEASON + 1}${String(m).padStart(2, '0')}`),
  ];
}

// Every fixture of the season, from ten monthly scoreboards.
export async function season() {
  const now = new Date();
  const thisMonth = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const lists = await Promise.all(seasonMonths().map(async (ym) => {
    const ttl = ym < thisMonth ? 6 * 3600e3 : ym === thisMonth ? 30e3 : 3600e3;
    const d = await getJSON(`${SITE}/scoreboard?dates=${ym}&limit=200`, ttl);
    return (d.events || []).map(shapeFixture);
  }));
  const seen = new Set();
  return lists.flat()
    .filter((f) => !seen.has(f.id) && seen.add(f.id))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// League table from every finished result plus games in progress as they stand.
// `move` compares with the table before today's games started.
export function table(fixtures) {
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

// ---------------------------------------------------------------- one match
export function shapeMatch(event, d) {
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

export function shapePlays(items) {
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

export const isFinal = (match, plays) =>
  match.status.state === 'post' && plays.some((p) => p.ty === 'end-regular-time' || p.ty === 'full-time' || p.ty === 'end-extra-time');

// Summary plus every play (ESPN pages them 1,000 at a time).
export async function fetchMatch(event) {
  const [summary, first] = await Promise.all([
    getJSON(`${SITE}/summary?event=${event}`, 8000),
    getJSON(`${CORE}/events/${event}/competitions/${event}/plays?limit=1000&page=1`, 8000),
  ]);
  const pages = [first];
  for (let p = 2; p <= (first.pageCount || 1); p++) {
    pages.push(await getJSON(`${CORE}/events/${event}/competitions/${event}/plays?limit=1000&page=${p}`, 8000));
  }
  const match = shapeMatch(event, summary);
  const plays = shapePlays(pages.flatMap((p) => p.items || []));
  return { id: event, final: isFinal(match, plays), match, plays };
}
