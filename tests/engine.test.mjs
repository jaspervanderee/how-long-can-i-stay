// Scenario tests against the real compiled data (run `npm run build` first).
// When data changes on purpose, update the expectations here with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { citizenshipPaths, evaluateAll, evaluateCountry, makeContext, parseVisit } from '../public/engine.js';

const data = JSON.parse(await readFile(new URL('../public/data.json', import.meta.url), 'utf8'));
const ctx = makeContext(data);
const country = (code) => data.countries.find((c) => c.code === code);
const run = (code, profile) => evaluateCountry(country(code), { circumstances: [], ...profile }, ctx);
const cell = (r, level) => r.cells[level - 1];

test('parseVisit understands every dataset value', () => {
  assert.deepEqual(parseVisit('90'), { kind: 'free', days: 90 });
  assert.equal(parseVisit('visa free').kind, 'free');
  assert.equal(parseVisit('visa on arrival').kind, 'voa');
  assert.equal(parseVisit('eta').kind, 'eta');
  assert.equal(parseVisit('e-visa').kind, 'evisa');
  assert.equal(parseVisit('visa required').kind, 'visa');
  assert.equal(parseVisit('no admission').kind, 'none');
  assert.equal(parseVisit('-1').kind, 'citizen');
  assert.equal(parseVisit(undefined).kind, 'unknown');
});

test('Panama, Dutch passport, $50k, $4k/month: nomad visa now, reforestation is the next hurdle', () => {
  const r = run('PA', { passports: ['NL'], budget: 50000, income: 4000 });
  assert.equal(cell(r, 1).status, 'open');
  assert.equal(cell(r, 1).stay.label, '90 days');
  assert.equal(cell(r, 2).status, 'open');
  assert.equal(cell(r, 2).route.id, 'pa-remote-worker');
  assert.equal(cell(r, 3).status, 'locked');
  assert.equal(cell(r, 3).route.id, 'pa-reforestation');
  assert.equal(cell(r, 3).shortBudget, 50000);
  assert.equal(r.next, cell(r, 3));
  assert.equal(cell(r, 5).status, 'blocked');
});

test('Panama, US passport: 180-day visit', () => {
  const r = run('PA', { passports: ['US'], budget: 0, income: 0 });
  assert.equal(cell(r, 1).stay.label, '180 days');
  assert.equal(cell(r, 2).status, 'locked');
});

test('Panama, $100k: reforestation now, permanent in 2 years, citizen in 7', () => {
  const r = run('PA', { passports: ['NL'], budget: 100000, income: 0 });
  assert.equal(cell(r, 3).status, 'open');
  assert.equal(cell(r, 3).route.id, 'pa-reforestation');
  assert.equal(cell(r, 4).status, 'later');
  assert.equal(cell(r, 4).years, 2);
  assert.equal(cell(r, 4).from.id, 'pa-reforestation');
  assert.equal(cell(r, 5).status, 'later');
  assert.equal(cell(r, 5).years, 7);
  assert.deepEqual(r.citizenship, { status: 'later', years: 7, route: cell(r, 5).route });
});

test('Panama, $300k: Qualified Investor gives permanent residence today, citizen in 5', () => {
  const r = run('PA', { passports: ['NL'], budget: 300000, income: 0 });
  assert.equal(cell(r, 4).status, 'open');
  assert.equal(cell(r, 4).route.id, 'pa-qualified-investor-new');
  assert.equal(cell(r, 5).years, 5);
  assert.equal(r.headline.label, 'Permanent from day one');
});

test('Panama Friendly Nations is only offered to listed passports', () => {
  const india = run('PA', { passports: ['IN'], budget: 200000, income: 0 });
  const fn = cell(india, 3).options.find((o) => o.route.id === 'pa-friendly-nations-property');
  assert.equal(fn.status, 'ineligible');
  const us = run('PA', { passports: ['US'], budget: 200000, income: 0 });
  assert.equal(cell(us, 3).options.find((o) => o.route.id === 'pa-friendly-nations-property').status, 'open');
});

test('Routes needing a personal circumstance stay hidden until declared', () => {
  const r = run('PA', { passports: ['NL'], budget: 0, income: 5000 });
  assert.ok(!cell(r, 4).options.some((o) => o.route.id === 'pa-pensionado'));
  const retired = run('PA', { passports: ['NL'], budget: 0, income: 5000, circumstances: ['pension'] });
  assert.equal(cell(retired, 4).route.id, 'pa-pensionado');
  assert.equal(cell(retired, 4).status, 'open');
});

test('Latvia, US passport, $50k, $4k/month: remote work visa is the next hurdle', () => {
  const r = run('LV', { passports: ['US'], budget: 50000, income: 4000 });
  assert.equal(cell(r, 1).stay.label, '90 days in any 180');
  assert.equal(cell(r, 2).status, 'locked');
  assert.equal(cell(r, 2).route.id, 'lv-remote-work-visa');
  assert.ok(cell(r, 2).shortIncome > 0);
  assert.equal(r.next, cell(r, 2));
  assert.equal(cell(r, 3).route.id, 'lv-company-investment');
});

test('Latvia: remote work visa time does not count toward permanent residence', () => {
  const r = run('LV', { passports: ['US'], budget: 0, income: 10000 });
  assert.equal(cell(r, 2).status, 'open');
  assert.equal(cell(r, 4).status, 'blocked');
});

test('Latvia, company investment: permanent after 5 years, citizen after 10, keeps a US passport', () => {
  const r = run('LV', { passports: ['US'], budget: 75000, income: 0 });
  assert.equal(cell(r, 3).status, 'open');
  assert.equal(cell(r, 4).years, 5);
  assert.equal(cell(r, 5).years, 10);
  assert.equal(cell(r, 5).route.keepPassport.anyOf[0], '@LV_DUAL_OK');
});

test('Latvia: closed property route never wins, fund route shows as not open yet', () => {
  const r = run('LV', { passports: ['IN'], budget: 400000, income: 0 });
  const opts = cell(r, 3).options;
  assert.equal(opts.find((o) => o.route.id === 'lv-property').status, 'closed');
  assert.equal(opts.find((o) => o.route.id === 'lv-investment-fund').status, 'pending');
  assert.equal(cell(r, 3).route.id, 'lv-company-investment');
});

test('Latvia investment routes exclude Russian passports', () => {
  const r = run('LV', { passports: ['RU'], budget: 400000, income: 0 });
  assert.equal(cell(r, 3).options.find((o) => o.route.id === 'lv-company-investment').status, 'ineligible');
});

test('Latvia, German passport: EU free movement at every level, citizen in 10 years', () => {
  const r = run('LV', { passports: ['DE'], budget: 0, income: 0 });
  assert.equal(cell(r, 1).route.id, 'lv-eu-visit');
  assert.equal(cell(r, 3).route.id, 'lv-eu-registration');
  assert.equal(cell(r, 4).route.id, 'lv-eu-permanent');
  assert.equal(cell(r, 4).years, 5);
  assert.equal(cell(r, 5).years, 10);
});

test('São Tomé: citizenship by donation at $95,750, data gaps in between', () => {
  const short = run('ST', { passports: ['US'], budget: 90000, income: 0 });
  assert.equal(cell(short, 1).stay.label, '15 days');
  assert.equal(cell(short, 2).status, 'gap');
  assert.equal(cell(short, 2).gap.kind, 'none');
  assert.equal(cell(short, 4).gap.kind, 'unknown');
  assert.equal(cell(short, 5).status, 'locked');
  assert.equal(cell(short, 5).shortBudget, 5750);
  const rich = run('ST', { passports: ['US'], budget: 100000, income: 0 });
  assert.equal(cell(rich, 5).status, 'open');
  assert.equal(cell(rich, 5).route.id, 'st-citizenship-donation');
});

test('São Tomé residence is only for work, business, family or study', () => {
  const r = run('ST', { passports: ['US'], budget: 50000, income: 10000 });
  assert.equal(cell(r, 3).status, 'conditional');
  assert.deepEqual(cell(r, 3).conditions.sort(), ['family-member', 'job-offer', 'own-business', 'study']);
  const founder = run('ST', { passports: ['US'], budget: 0, income: 0, circumstances: ['own-business'] });
  assert.equal(cell(founder, 3).status, 'open');
  assert.equal(cell(founder, 5).years, 5); // naturalisation after 5 years of residence
});

test('São Tomé, Indian passport: eVisa needed for a visit', () => {
  const r = run('ST', { passports: ['IN'], budget: 0, income: 0 });
  assert.equal(cell(r, 1).status, 'open');
  assert.equal(cell(r, 1).paperwork, 'eVisa first');
});

test('Second passport: best visit and eligibility across both', () => {
  const r = run('PA', { passports: ['IN', 'CA'], budget: 200000, income: 0 });
  assert.equal(cell(r, 1).stay.label, '180 days');
  assert.equal(cell(r, 3).options.find((o) => o.route.id === 'pa-friendly-nations-property').status, 'open');
});

test('Holding the country passport shows citizen', () => {
  const r = run('LV', { passports: ['LV'], budget: 0, income: 0 });
  assert.equal(r.citizen, true);
});

const paths = (code, profile) => citizenshipPaths(country(code), { circumstances: [], ...profile }, ctx);
const ids = (p) => p.steps.map((s) => s.route.id);

test('Latvia paths: company investment, 10 years, short of budget at $50k', () => {
  const p = paths('LV', { passports: ['US'], budget: 50000, income: 0 });
  assert.deepEqual(ids(p.cheapest), ['lv-company-investment', 'lv-permanent', 'lv-naturalisation']);
  assert.equal(p.cheapest.years, 10);
  assert.equal(p.cheapest.shortBudget, p.cheapest.cost - 50000);
  assert.equal(p.affordable, null);
  // The fund route is not running yet, so it is never offered as a path
  assert.ok(![p.cheapest, p.fastest].some((x) => ids(x).includes('lv-investment-fund')));
});

test('Latvia paths: EU citizens go through free movement at no cost', () => {
  const p = paths('LV', { passports: ['DE'], budget: 0, income: 0 });
  assert.deepEqual(ids(p.affordable), ['lv-eu-registration', 'lv-eu-permanent', 'lv-naturalisation']);
  assert.equal(p.affordable.cost, 0);
});

test('Latvia paths: none for Russian passports (investment routes barred)', () => {
  const p = paths('LV', { passports: ['RU'], budget: 1000000, income: 0 });
  assert.equal(p.all.length, 0);
});

test('Panama paths: cheapest is reforestation (7 years), fastest is Qualified Investor (5 years)', () => {
  const p = paths('PA', { passports: ['NL'], budget: 100000, income: 0 });
  assert.deepEqual(ids(p.cheapest), ['pa-reforestation', 'pa-permanent-after-provisional', 'pa-naturalisation']);
  assert.equal(p.cheapest.years, 7);
  assert.deepEqual(ids(p.fastest), ['pa-qualified-investor-new', 'pa-naturalisation']);
  assert.equal(p.affordable, p.cheapest);
});

test('Countries are ranked by the longest stay open today', () => {
  const order = (budget) => evaluateAll(data, { passports: ['US'], budget, income: 4000, circumstances: [] }, ctx).countries.map((c) => c.code);
  // $300k: citizenship (ST) > permanent (PA) > residence (LV)
  assert.deepEqual(order(300000), ['ST', 'PA', 'LV']);
  // $0: Panama's 180-day US visit beats Latvia's 90 days and São Tomé's 15
  assert.deepEqual(order(0), ['PA', 'LV', 'ST']);
});

test('Overall best stay picks the country with the highest level open today', () => {
  const res = evaluateAll(data, { passports: ['NL'], budget: 300000, income: 4000, circumstances: [] }, ctx);
  assert.deepEqual(res.best.countries, ['São Tomé and Príncipe']);
  assert.equal(res.best.label, 'For life');
});
