// Fetches the ECB euro reference rates (free, no key, published every
// working day around 16:00 CET) and writes data/fx.json as "USD per 1 unit
// of currency", so route amounts kept in their original currency can be
// shown in USD.
import { writeFile } from 'node:fs/promises';
import { DATA_DIR, path, readJson } from './lib/files.mjs';

const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

const res = await fetch(ECB_URL);
if (!res.ok) throw new Error(`ECB request failed: ${res.status}`);
const xml = await res.text();

const date = xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
const eurRates = { EUR: 1 };
for (const [, cur, rate] of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) {
  eurRates[cur] = Number(rate);
}
if (!date || !eurRates.USD) throw new Error('Could not parse the ECB feed');

// eurRates[X] = units of X per 1 EUR, so USD per 1 X = USD-per-EUR / X-per-EUR.
const usdPer = {};
for (const [cur, perEur] of Object.entries(eurRates)) {
  usdPer[cur] = Number((eurRates.USD / perEur).toFixed(6));
}
usdPer.USD = 1;

const file = path.join(DATA_DIR, 'fx.json');
const previous = await readJson(file).catch(() => null);
const out = { source: 'European Central Bank euro reference rates', url: ECB_URL, date, usdPer };
await writeFile(file, JSON.stringify(out, null, 2) + '\n');

const before = previous?.usdPer?.EUR;
console.log(`fx: ${date}, €1 = $${usdPer.EUR}${before && before !== usdPer.EUR ? ` (was $${before})` : ''}`);
