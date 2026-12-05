// Saves Premier League matches to docs/archive/ as gzipped JSON, with an
// index.json the page reads to know which finished games it can load locally.

import { readFile, writeFile, mkdir, readdir, rename } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as espn from './docs/js/espn.js';

export const ARCHIVE = process.env.ARCHIVE_DIR || fileURLToPath(new URL('./docs/archive/', import.meta.url));
const INDEX = join(ARCHIVE, 'index.json');
const path = (id) => join(ARCHIVE, `${id}.json.gz`);

export const index = new Map(); // id -> { final, capturedAt, plays }

async function atomicWrite(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

export async function loadIndex() {
  await mkdir(ARCHIVE, { recursive: true });
  index.clear();
  for (const f of await readdir(ARCHIVE)) {
    const id = f.match(/^(\d+)\.json\.gz$/)?.[1];
    if (!id) continue;
    try {
      const rec = JSON.parse(gunzipSync(await readFile(path(id))).toString('utf8'));
      index.set(id, { final: !!rec.final, capturedAt: rec.capturedAt, plays: rec.plays.length });
    } catch (e) {
      console.warn('bad archive', f, e.message);
    }
  }
  await saveIndex();
  return index;
}

async function saveIndex() {
  const obj = Object.fromEntries([...index.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  await atomicWrite(INDEX, JSON.stringify(obj));
}

export async function save(rec) {
  const out = { ...rec, capturedAt: Date.now() };
  await atomicWrite(path(rec.id), gzipSync(JSON.stringify(out)));
  index.set(rec.id, { final: rec.final, capturedAt: out.capturedAt, plays: rec.plays.length });
  await saveIndex();
}

// Snapshot live games, finish off games that have just ended.
const lastSnapshot = new Map();
export async function captureLive() {
  for (const f of await espn.scoreboard()) {
    if (f.state === 'pre' || index.get(f.id)?.final) continue;
    if (f.state === 'in' && Date.now() - (lastSnapshot.get(f.id) || 0) < 60000) continue;
    const rec = await espn.fetchMatch(f.id);
    if (!rec.plays.length) continue;
    lastSnapshot.set(f.id, Date.now());
    await save(rec);
    if (rec.final) console.log(`saved ${f.short} (full time)`);
  }
}

// Every finished game this season that isn't saved yet.
export async function backfill({ log = console.log } = {}) {
  const todo = (await espn.season()).filter((f) => f.state === 'post' && !index.get(f.id)?.final);
  if (todo.length) log(`backfill: ${todo.length} finished matches to save`);
  for (const f of todo) {
    try {
      const rec = await espn.fetchMatch(f.id);
      await save(rec);
      log(`saved ${f.short} (${f.date.slice(0, 10)})${rec.final ? '' : ' (feed incomplete, will retry)'}`);
    } catch (e) {
      log(`failed ${f.short}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return todo.length;
}
