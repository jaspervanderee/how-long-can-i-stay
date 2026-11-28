// Prints the review queue (stale, unverified, low-confidence routes, open
// review notes) and writes data/watchlist.txt: one source URL per line, ready
// to import into a page-change monitor such as changedetection.io.
import { writeFile } from 'node:fs/promises';
import { DATA_DIR, path, readCountries, readJson, daysBetween, today } from './lib/files.mjs';
import { STALE_AFTER_DAYS } from './lib/validate.mjs';

const countries = await readCountries();
const meta = await readJson(path.join(DATA_DIR, 'visits-meta.json')).catch(() => null);
const fx = await readJson(path.join(DATA_DIR, 'fx.json')).catch(() => null);
const now = today();

const queue = [];
const urls = new Map(); // url -> [route ids]
for (const { data: c } of countries) {
  for (const r of c.routes) {
    const reasons = [];
    if (!r.checked) reasons.push('never checked');
    else if (daysBetween(r.checked, now) > STALE_AFTER_DAYS) reasons.push(`checked ${r.checked}`);
    if (r.confidence === 'low' || r.confidence === 'unverified') reasons.push(`confidence ${r.confidence}`);
    if (r.review) reasons.push(`note: ${r.review}`);
    if (reasons.length) queue.push({ id: r.id, country: c.name, reasons });
    for (const s of r.sources ?? []) {
      if (s.kind === 'dataset') continue;
      if (!urls.has(s.url)) urls.set(s.url, []);
      urls.get(s.url).push(r.id);
    }
  }
}

console.log(`Review queue (${queue.length})`);
for (const q of queue) console.log(`- ${q.country} / ${q.id}\n    ${q.reasons.join('\n    ')}`);

console.log('\nFeeds');
if (fx) console.log(`- FX: ECB ${fx.date} (${daysBetween(fx.date, now)} days old)`);
if (meta) {
  const age = meta.upstreamUpdated ? daysBetween(meta.upstreamUpdated, now) : null;
  console.log(`- Visits: upstream updated ${meta.upstreamUpdated ?? 'unknown'}${age !== null ? ` (${age} days old)` : ''}, fetched ${meta.fetched}`);
  if (age !== null && age > 90) console.log('    Upstream is more than 90 days old. Spot-check visit rules on official sites.');
}

const sorted = [...urls.keys()].sort();
await writeFile(path.join(DATA_DIR, 'watchlist.txt'), sorted.join('\n') + '\n');
console.log(`\nWrote data/watchlist.txt (${sorted.length} source URLs to monitor)`);
