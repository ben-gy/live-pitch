// Local server: serves docs/ (the same files GitHub Pages serves) and, while it
// runs, keeps docs/archive/ up to date with every Premier League match.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as capture from './capture.mjs';

const ROOT = fileURLToPath(new URL('./docs/', import.meta.url));
const PORT = Number(process.env.PORT || 4610);
const CAPTURE = process.env.CAPTURE !== '0';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.gz': 'application/gzip', '.txt': 'text/plain',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    let rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (rel.endsWith('/')) rel += 'index.html';
    const file = rel.startsWith('/archive/') ? join(capture.ARCHIVE, rel.slice(9)) : join(ROOT, rel);
    if (!file.startsWith(ROOT) && !file.startsWith(capture.ARCHIVE)) throw Object.assign(new Error('forbidden'), { code: 'ENOENT' });
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (err) {
    res.writeHead(err.code === 'ENOENT' || err.code === 'EISDIR' ? 404 : 500, { 'content-type': 'text/plain' });
    res.end(err.code === 'ENOENT' ? 'not found' : String(err.message));
  }
});

await capture.loadIndex();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Live Pitch on http://127.0.0.1:${PORT} (${capture.index.size} matches saved)`);
  if (!CAPTURE) return;
  const live = () => capture.captureLive().catch((e) => console.error('capture', e.message));
  const back = () => capture.backfill().catch((e) => console.error('backfill', e.message));
  live();
  setInterval(live, 30000);
  setTimeout(back, 3000);
  setInterval(back, 3600e3);
});
