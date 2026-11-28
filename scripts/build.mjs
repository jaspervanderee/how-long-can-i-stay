// Validates the curated data and compiles it into public/data.json, the only
// file the website loads. Amounts stay in their original currency in
// data/countries/*.json and are converted to USD here with the latest ECB rate.
import { writeFile } from 'node:fs/promises';
import { DATA_DIR, PUBLIC_DIR, path, readCountries, readJson } from './lib/files.mjs';
import { expandGroups, validate } from './lib/validate.mjs';

const [countries, groups, passports, visits, visitsMeta, fx] = await Promise.all([
  readCountries(),
  readJson(path.join(DATA_DIR, 'groups.json')),
  readJson(path.join(DATA_DIR, 'passports.json')),
  readJson(path.join(DATA_DIR, 'visits.json')),
  readJson(path.join(DATA_DIR, 'visits-meta.json')),
  readJson(path.join(DATA_DIR, 'fx.json')),
]);

const { errors, warnings } = validate({ countries, groups, passports, fx });
for (const w of warnings) console.warn(`warn  ${w}`);
for (const e of errors) console.error(`error ${e}`);
if (errors.length) {
  console.error(`\nBuild failed: ${errors.length} error(s).`);
  process.exit(1);
}

// Converted amounts are rounded to $100 so a daily rate change does not
// suggest false precision.
const toUsd = (amount, currency) => {
  if (currency === 'USD') return amount;
  return Math.round((amount * fx.usdPer[currency]) / 100) * 100;
};

const compiled = countries
  .map(({ data: c }) => ({
    ...c,
    routes: c.routes.map((r) => {
      if (!r.needs) return r;
      const needs = { ...r.needs };
      if (needs.budget) needs.budget = needs.budget.map((i) => ({ ...i, usd: toUsd(i.amount, i.currency) }));
      if (needs.income) needs.income = { ...needs.income, usd: toUsd(needs.income.amount, needs.income.currency) };
      return { ...r, needs };
    }),
  }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

const coveredVisits = Object.fromEntries(compiled.map((c) => [c.code, visits[c.code] ?? {}]));
const reviewed = compiled.map((c) => c.reviewed).sort();

const out = {
  generated: new Date().toISOString(),
  reviewed: { oldest: reviewed[0], newest: reviewed.at(-1) },
  fx: { source: fx.source, date: fx.date, usdPer: fx.usdPer },
  visitsMeta,
  passports,
  groups: expandGroups(groups),
  countries: compiled,
  visits: coveredVisits,
};

await writeFile(path.join(PUBLIC_DIR, 'data.json'), JSON.stringify(out));
const routeCount = compiled.reduce((n, c) => n + c.routes.length, 0);
console.log(`\nBuilt public/data.json: ${compiled.length} countries, ${routeCount} routes, ${warnings.length} warning(s).`);
