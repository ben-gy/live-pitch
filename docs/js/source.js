// Where match data comes from: the saved archive next to the page when a
// finished game is in it, otherwise ESPN directly from the browser.

import * as espn from './espn.js';

let indexPromise = null;
export function archiveIndex() {
  indexPromise ||= fetch('archive/index.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return indexPromise;
}

async function readArchive(id) {
  const r = await fetch(`archive/${id}.json.gz`);
  if (!r.ok) throw new Error(`archive ${id}: ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  // Some servers decompress .gz on the way; only inflate if it still looks gzipped.
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

export async function record(event) {
  const idx = await archiveIndex();
  if (idx[event]?.final) {
    try { return await readArchive(event); } catch (e) { console.warn('archive read failed, using ESPN', e); }
  }
  return espn.fetchMatch(event);
}

export async function season() {
  const [list, idx] = await Promise.all([espn.season(), archiveIndex()]);
  return list.map((f) => ({ ...f, captured: idx[f.id]?.final ? 'full' : null }));
}

export const scoreboard = () => espn.scoreboard();
export async function table() { return espn.table(await espn.season()); }
