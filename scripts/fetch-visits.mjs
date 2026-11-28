// Downloads the Passport Index dataset (MIT, 199 x 199 passports) and writes:
//   data/raw/passport-index-tidy-iso2.csv  untouched upstream copy
//   data/passports.json                    [{ code, name }] for the passport picker
//   data/visits.json                       { destination: { passport: requirement } }
//   data/visits-meta.json                  where the data came from and how old it is
// It also prints every change for destinations we cover, for human review.
//
// Upstream: github.com/imorte/passport-index-data (successor of the archived
// ilyankou/passport-index-dataset). Values: a number of visa-free days,
// "visa free", "visa on arrival", "eta", "e-visa", "visa required",
// "no admission", or "-1" (own passport).
import { mkdir, writeFile } from 'node:fs/promises';
import { DATA_DIR, path, readCountries, readJson, today } from './lib/files.mjs';

const REPO = 'imorte/passport-index-data';
const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
const ISO_FILE = 'passport-index-tidy-iso2.csv';
const NAME_FILE = 'passport-index-tidy.csv';

// Display-name fixes on top of the upstream names.
const NAME_FIXES = {
  ST: 'São Tomé and Príncipe',
  SZ: 'Eswatini',
  CZ: 'Czechia',
  VA: 'Vatican City',
  MO: 'Macau',
  CI: "Côte d'Ivoire",
};

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'how-long-can-i-stay-data-fetcher' } });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}

function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows.slice(1); // drop header
}

const [isoCsv, nameCsv] = await Promise.all([get(`${RAW}/${ISO_FILE}`), get(`${RAW}/${NAME_FILE}`)]);
const isoRows = parseCsv(isoCsv);
const nameRows = parseCsv(nameCsv);
if (isoRows.length !== nameRows.length || isoRows.length < 30000) {
  throw new Error(`Unexpected dataset shape: ${isoRows.length} vs ${nameRows.length} rows`);
}

// Both files list the same rows in the same order, so zip them for names.
const names = {};
const visits = {};
isoRows.forEach(([passport, destination, requirement], i) => {
  names[passport] = nameRows[i][0];
  names[destination] = nameRows[i][1];
  (visits[destination] ??= {})[passport] = requirement.trim().toLowerCase();
});

const passports = Object.keys(names)
  .sort()
  .map((code) => ({ code, name: NAME_FIXES[code] ?? names[code] }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

// When did upstream last change the file?
let upstreamUpdated = null;
try {
  const commits = JSON.parse(await get(`https://api.github.com/repos/${REPO}/commits?path=${ISO_FILE}&per_page=1`));
  upstreamUpdated = commits[0]?.commit?.committer?.date?.slice(0, 10) ?? null;
} catch (err) {
  console.warn(`Could not read upstream commit date: ${err.message}`);
}

// Report changes for the destinations we cover before overwriting.
const visitsFile = path.join(DATA_DIR, 'visits.json');
const previous = await readJson(visitsFile).catch(() => null);
const covered = (await readCountries()).map((c) => c.data.code);
if (previous) {
  let changes = 0;
  for (const dest of covered) {
    for (const [p, now] of Object.entries(visits[dest] ?? {})) {
      const before = previous[dest]?.[p];
      if (before !== now) {
        changes++;
        console.log(`  changed ${p} -> ${dest}: ${before ?? '(none)'} -> ${now}`);
      }
    }
  }
  console.log(changes ? `visits: ${changes} change(s) for covered countries, review before publishing` : 'visits: no changes for covered countries');
}

await mkdir(path.join(DATA_DIR, 'raw'), { recursive: true });
await writeFile(path.join(DATA_DIR, 'raw', ISO_FILE), isoCsv);
await writeFile(path.join(DATA_DIR, 'passports.json'), JSON.stringify(passports, null, 1) + '\n');

// One destination per line keeps git diffs readable.
const destinations = Object.keys(visits).sort();
const body = destinations.map((d) => `  ${JSON.stringify(d)}: ${JSON.stringify(sortKeys(visits[d]))}`).join(',\n');
await writeFile(visitsFile, `{\n${body}\n}\n`);

await writeFile(
  path.join(DATA_DIR, 'visits-meta.json'),
  JSON.stringify({ source: `https://github.com/${REPO}`, licence: 'MIT', upstreamUpdated, fetched: today(), passports: passports.length }, null, 2) + '\n',
);

console.log(`visits: ${passports.length} passports, upstream updated ${upstreamUpdated ?? 'unknown'}`);

function sortKeys(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}
