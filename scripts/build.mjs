// Validates the curated data and compiles it into public/data.json, the only
// file the website loads. Amounts stay in their original currency in
// data/countries/*.json and are converted to USD here with the latest ECB rate.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { DATA_DIR, PUBLIC_DIR, ROOT, path, readCountries, readJson } from './lib/files.mjs';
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
    slug: slugify(c.name),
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

// Country pages: one static HTML shell per country with `page: true`, at
// /<slug>/, so each has its own URL, title and description for search
// engines. country.js fills in the content from data.json.
const template = await readFile(path.join(ROOT, 'templates', 'country.html'), 'utf8');
const pages = [];
for (const c of compiled) {
  const dir = path.join(PUBLIC_DIR, c.slug);
  await rm(dir, { recursive: true, force: true });
  if (!c.page) continue;
  const levels = new Set(c.routes.map((r) => r.level));
  const vars = {
    CODE: c.code,
    NAME: c.name,
    REGION: c.region,
    TITLE: `How long can I stay in ${c.name}? Every route from visit to citizenship`,
    DESCRIPTION: `All ${c.routes.length} legal ways to stay in ${c.name}${levels.has(5) ? ', from a short visit to citizenship' : ''}: costs, income rules, waiting times and sources, checked ${c.reviewed}.`,
  };
  const html = template.replace(/\{\{(\w+)\}\}/g, (m, key) => (key in vars ? escapeHtml(vars[key]) : m));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), html);
  pages.push(`/${c.slug}/`);
}

const routeCount = compiled.reduce((n, c) => n + c.routes.length, 0);
console.log(`\nBuilt public/data.json: ${compiled.length} countries, ${routeCount} routes, ${warnings.length} warning(s).`);
if (pages.length) console.log(`Country pages: ${pages.join(', ')}`);

function slugify(name) {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
