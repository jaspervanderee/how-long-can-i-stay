// Checks curated country files before they are published. Errors stop the
// build. Warnings (missing sources, stale checks) are printed for review.
import { daysBetween, today } from './files.mjs';

export const STALE_AFTER_DAYS = 120;

const TYPES = new Set([
  'visit', 'free-movement', 'remote-work', 'investment', 'property', 'deposit', 'donation',
  'employment', 'business', 'retirement', 'family', 'ancestry', 'study', 'residence-time', 'naturalisation',
]);
const STATUSES = new Set(['open', 'not-yet-open', 'closed']);
const CONFIDENCE = new Set(['high', 'medium', 'low', 'unverified']);
const BUDGET_KINDS = new Set(['investment', 'property', 'deposit', 'donation', 'fee']);
const SOURCE_KINDS = new Set(['official', 'law', 'dataset', 'secondary']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validate({ countries, groups, passports, fx }) {
  const errors = [];
  const warnings = [];
  const codes = new Set(passports.map((p) => p.code));
  const seenIds = new Map();
  const now = today();

  for (const [name, g] of Object.entries(groups)) {
    for (const m of g.members) checkCode(m, `group ${name}`);
  }

  for (const { file, data: c } of countries) {
    const at = (msg) => `${file}: ${msg}`;
    if (!/^[A-Z]{2}$/.test(c.code ?? '')) errors.push(at('code must be an ISO 3166-1 alpha-2 code'));
    else if (!codes.has(c.code)) errors.push(at(`code ${c.code} is not in passports.json`));
    if (!c.name) errors.push(at('missing name'));
    if (!c.region) errors.push(at('missing region'));
    if (!DATE.test(c.reviewed ?? '')) errors.push(at('reviewed must be YYYY-MM-DD'));
    if (!Array.isArray(c.routes) || !c.routes.length) {
      errors.push(at('routes must be a non-empty array'));
      continue;
    }
    for (const [lvl, n] of Object.entries(c.levelNotes ?? {})) {
      if (!['1', '2', '3', '4', '5'].includes(lvl)) errors.push(at(`levelNotes key ${lvl} must be 1-5`));
      if (!['none', 'unknown'].includes(n.kind)) errors.push(at(`levelNotes.${lvl}.kind must be none or unknown`));
    }

    const byId = new Map(c.routes.map((r) => [r.id, r]));
    if (!c.routes.some((r) => r.type === 'visit')) warnings.push(at('no visit route, level 1 will be empty'));

    for (const r of c.routes) {
      const ra = (msg) => at(`route ${r.id ?? '(no id)'}: ${msg}`);
      if (!r.id) errors.push(ra('missing id'));
      else if (seenIds.has(r.id)) errors.push(ra(`duplicate id (also in ${seenIds.get(r.id)})`));
      else seenIds.set(r.id, file);
      if (![1, 2, 3, 4, 5].includes(r.level)) errors.push(ra('level must be 1-5'));
      if (!r.name) errors.push(ra('missing name'));
      if (!TYPES.has(r.type)) errors.push(ra(`unknown type "${r.type}"`));
      if (r.status && !STATUSES.has(r.status)) errors.push(ra(`unknown status "${r.status}"`));
      if (r.status === 'closed' && !DATE.test(r.closedOn ?? '')) errors.push(ra('closed routes need closedOn'));
      if (r.type !== 'visit' && !r.stay?.label) errors.push(ra('missing stay.label'));
      if (r.stay && r.stay.months !== null && typeof r.stay.months !== 'number') errors.push(ra('stay.months must be a number or null'));
      if (typeof r.counts !== 'boolean') errors.push(ra('counts must be true or false (does time here count toward the next level?)'));

      for (const key of ['anyOf', 'noneOf']) {
        for (const ref of r.eligible?.[key] ?? []) checkRef(ref, ra);
      }
      for (const ref of r.keepPassport?.anyOf ?? []) checkRef(ref, ra);

      const n = r.needs ?? {};
      for (const item of n.budget ?? []) {
        if (!(item.amount > 0)) errors.push(ra('budget item needs a positive amount'));
        if (!fx.usdPer[item.currency]) errors.push(ra(`no FX rate for ${item.currency}`));
        if (!BUDGET_KINDS.has(item.kind)) errors.push(ra(`unknown budget kind "${item.kind}"`));
        if (!item.label) errors.push(ra('budget item needs a label'));
      }
      if (n.income) {
        if (!(n.income.amount > 0)) errors.push(ra('income needs a positive amount'));
        if (!fx.usdPer[n.income.currency]) errors.push(ra(`no FX rate for ${n.income.currency}`));
        if (n.income.per !== 'month') errors.push(ra('income.per must be "month"'));
      }
      if (n.time) {
        if (!(n.time.years > 0)) errors.push(ra('time.years must be positive'));
        const after = n.time.after ?? {};
        if (after.routes) {
          for (const id of after.routes) {
            const p = byId.get(id);
            if (!p) errors.push(ra(`time.after references unknown route ${id}`));
            else if (p.level >= r.level) errors.push(ra(`time.after route ${id} must be at a lower level`));
          }
        } else if (!(after.level >= 1 && after.level < r.level)) {
          errors.push(ra('time.after needs routes[] or a level lower than this route'));
        }
      }

      if (!CONFIDENCE.has(r.confidence)) errors.push(ra('confidence must be high, medium, low or unverified'));
      if (!r.sources?.length) warnings.push(ra('no sources'));
      for (const s of r.sources ?? []) {
        if (!/^https:\/\//.test(s.url ?? '')) errors.push(ra(`source url must be https: ${s.url}`));
        if (!SOURCE_KINDS.has(s.kind)) errors.push(ra(`unknown source kind "${s.kind}"`));
      }
      if (r.sources?.length && !r.sources.some((s) => s.kind === 'official' || s.kind === 'law' || s.kind === 'dataset')) {
        warnings.push(ra('only secondary sources, find an official page or law text'));
      }
      if (!r.checked) warnings.push(ra('never checked'));
      else if (!DATE.test(r.checked)) errors.push(ra('checked must be YYYY-MM-DD'));
      else if (daysBetween(r.checked, now) > STALE_AFTER_DAYS) warnings.push(ra(`last checked ${r.checked}, older than ${STALE_AFTER_DAYS} days`));
      if (r.confidence === 'low' || r.confidence === 'unverified') warnings.push(ra(`confidence ${r.confidence}${r.review ? `: ${r.review}` : ''}`));
    }
  }
  return { errors, warnings };

  function checkCode(code, where) {
    if (code.startsWith('@')) {
      if (!groups[code.slice(1)]) errors.push(`${where}: unknown group ${code}`);
    } else if (!codes.has(code)) errors.push(`${where}: unknown passport code ${code}`);
  }
  function checkRef(ref, ra) {
    if (ref.startsWith('@')) {
      if (!groups[ref.slice(1)]) errors.push(ra(`unknown group ${ref}`));
    } else if (!codes.has(ref)) errors.push(ra(`unknown passport code ${ref}`));
  }
}

// Flatten "@GROUP" references so the browser only sees plain code lists.
export function expandGroups(groups) {
  const out = {};
  const resolve = (name, stack = []) => {
    if (stack.includes(name)) throw new Error(`Group cycle: ${[...stack, name].join(' -> ')}`);
    const set = new Set();
    for (const m of groups[name].members) {
      if (m.startsWith('@')) resolve(m.slice(1), [...stack, name]).forEach((c) => set.add(c));
      else set.add(m);
    }
    return set;
  };
  for (const name of Object.keys(groups)) out[name] = { name: groups[name].name, members: [...resolve(name)].sort() };
  return out;
}
