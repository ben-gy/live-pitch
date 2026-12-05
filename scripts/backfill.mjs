// One-off: save every finished Premier League game this season into docs/archive/.
//   node scripts/backfill.mjs
import * as capture from '../capture.mjs';

await capture.loadIndex();
const before = [...capture.index.values()].filter((v) => v.final).length;
await capture.backfill();
const after = [...capture.index.values()].filter((v) => v.final).length;
console.log(`archive: ${after} finished matches (${after - before} new)`);
