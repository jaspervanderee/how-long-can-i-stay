// Route engine: turns compiled country data plus a visitor profile into the
// five-level overview. Pure functions, no DOM, so the browser and the node
// tests run the same code.
//
// profile = { passports: ['NL'], budget: 50000, income: 4000, circumstances: [] }
// Amounts are USD. budget is one-off money; income is monthly.

export const LEVELS = [
  { n: 1, name: 'Visit', hint: 'Days to months' },
  { n: 2, name: 'Long stay', hint: '1 to 2 years' },
  { n: 3, name: 'Temporary residence', hint: 'Permits you renew' },
  { n: 4, name: 'Permanent residence', hint: 'Stay as long as you like' },
  { n: 5, name: 'Citizen', hint: 'Your country too: passport and vote' },
];

// Status of a route for this visitor, best first.
//   open       usable today
//   later      usable after living somewhere for `years`
//   pending    affordable, but the route is not running yet
//   locked     budget or income falls short (the gap is known)
//   blocked    needs time on an earlier level that is not reachable
//   ineligible not for these passports
//   closed     route was abolished
const RANK = { open: 7, later: 6, pending: 5, locked: 4, blocked: 3, ineligible: 2, closed: 1 };

const VISIT_RANK = { free: 6, voa: 5, eta: 4, evisa: 3, visa: 2, unknown: 1, none: 0 };
const VISIT_VIA = {
  free: 'Visa-free visit',
  voa: 'Visa on arrival',
  eta: 'Visit with an online travel authorisation',
  evisa: 'eVisa, apply online',
  visa: 'Visa from an embassy',
  none: 'No entry for your passport',
  unknown: 'No visit data',
};
const PAPERWORK = { eta: 'ETA first', evisa: 'eVisa first', visa: 'Visa first' };

export function makeContext(data) {
  const groups = {};
  for (const [key, g] of Object.entries(data.groups)) groups[key] = new Set(g.members);
  const names = Object.fromEntries(data.passports.map((p) => [p.code, p.name]));
  return { groups, names, visits: data.visits ?? {} };
}

function expand(list, ctx) {
  const out = new Set();
  for (const item of list ?? []) {
    if (item.startsWith('@')) ctx.groups[item.slice(1)]?.forEach((c) => out.add(c));
    else out.add(item);
  }
  return out;
}

function isEligible(route, profile, ctx) {
  const e = route.eligible;
  if (!e) return true;
  if (e.anyOf) {
    const ok = expand(e.anyOf, ctx);
    if (!profile.passports.some((p) => ok.has(p))) return false;
  }
  if (e.noneOf) {
    const barred = expand(e.noneOf, ctx);
    if (profile.passports.some((p) => barred.has(p))) return false;
  }
  return true;
}

export function parseVisit(value) {
  if (value == null) return { kind: 'unknown', days: null };
  const v = String(value).trim().toLowerCase();
  if (v === '-1') return { kind: 'citizen', days: null };
  if (/^\d+$/.test(v)) return { kind: 'free', days: Number(v) };
  if (v === 'visa free') return { kind: 'free', days: null };
  if (v === 'visa on arrival') return { kind: 'voa', days: null };
  if (v === 'eta') return { kind: 'eta', days: null };
  if (v === 'e-visa') return { kind: 'evisa', days: null };
  if (v === 'visa required') return { kind: 'visa', days: null };
  if (v === 'no admission') return { kind: 'none', days: null };
  return { kind: 'unknown', days: null };
}

// Best visit option across all of the visitor's passports.
function bestVisit(country, profile, ctx) {
  const table = ctx.visits[country.code] ?? {};
  let best = null;
  for (const p of profile.passports) {
    const v = { ...parseVisit(table[p]), passport: p };
    if (!best) best = v;
    else {
      const ra = VISIT_RANK[v.kind] ?? 1;
      const rb = VISIT_RANK[best.kind] ?? 1;
      if (ra > rb || (ra === rb && (v.days ?? Infinity) > (best.days ?? Infinity))) best = v;
    }
  }
  return best;
}

function visitStay(route, v) {
  const cfg = route.visit ?? {};
  if (v.kind === 'free' || v.kind === 'voa' || v.kind === 'eta') {
    if (v.days) return { months: v.days / 30, label: (cfg.daysLabel ?? '{days} days').replace('{days}', v.days) };
    return v.kind === 'free' ? { months: 3, label: 'No fixed limit' } : { months: 1, label: 'Short visit' };
  }
  if (cfg.visaDays) return { months: cfg.visaDays / 30, label: `Up to ${cfg.visaDays} days` };
  return { months: 0.5, label: 'Length set by your visa' };
}

const sum = (items) => items.reduce((s, i) => s + (i.usd ?? i.amount), 0);

export function evaluateCountry(country, profile, ctx) {
  if (profile.passports.includes(country.code)) {
    return { code: country.code, name: country.name, region: country.region, country, citizen: true, cells: [], headline: { label: 'Citizen', score: Infinity } };
  }

  const have = new Set(profile.circumstances ?? []);
  // Routes that need a personal circumstance (pension, spouse, job offer...)
  // only appear once the visitor says it applies to them.
  const applies = (r) => (r.needs?.circumstances ?? []).every((c) => have.has(c));
  const routes = country.routes.filter(applies).sort((a, b) => a.level - b.level);
  const hidden = country.routes.filter((r) => !applies(r) && r.status !== 'closed');

  const evals = new Map();
  for (const r of routes) evals.set(r.id, evalRoute(r));

  function evalRoute(r) {
    const e = {
      route: r,
      status: null,
      years: 0,
      from: null,
      cost: sum(r.needs?.budget ?? []),
      income: r.needs?.income ? (r.needs.income.usd ?? r.needs.income.amount) : 0,
      shortBudget: 0,
      shortIncome: 0,
      stay: r.stay ?? null,
      paperwork: null,
      visit: null,
    };
    if (r.status === 'closed') return { ...e, status: 'closed' };
    if (!isEligible(r, profile, ctx)) return { ...e, status: 'ineligible' };

    if (r.type === 'visit') {
      const v = bestVisit(country, profile, ctx);
      e.visit = v;
      if (!v || v.kind === 'none' || v.kind === 'unknown') return { ...e, status: 'ineligible' };
      return { ...e, status: 'open', stay: visitStay(r, v), paperwork: PAPERWORK[v.kind] ?? null };
    }

    e.shortBudget = Math.max(0, e.cost - profile.budget);
    e.shortIncome = Math.max(0, e.income - profile.income);

    const t = r.needs?.time;
    if (t) {
      // Earliest time to qualify: time to reach a qualifying earlier route,
      // plus the years required on it.
      let best = null;
      for (const p of evals.values()) {
        if (!countsToward(p.route, t, r)) continue;
        if (p.status !== 'open' && p.status !== 'later') continue;
        const years = p.years + t.years;
        if (!best || years < best.years) best = { years, from: p.route };
      }
      if (!best) return { ...e, status: 'blocked' };
      e.years = best.years;
      e.from = best.from;
    }

    if (e.shortBudget > 0 || e.shortIncome > 0) e.status = 'locked';
    else if (r.status === 'not-yet-open') e.status = 'pending';
    else e.status = e.years > 0 ? 'later' : 'open';
    return e;
  }

  const all = [...evals.values()];
  const cells = LEVELS.map((L) => {
    const options = all.filter((e) => e.route.level === L.n).sort(compare);
    if (!options.length) {
      // Routes exist at this level, but only for people with a job, family,
      // business... there. Say so instead of showing a gap.
      const onlyIf = hidden.filter((r) => r.level === L.n);
      if (onlyIf.length) {
        const conditions = [...new Set(onlyIf.flatMap((r) => r.needs.circumstances))];
        return { level: L.n, status: 'conditional', conditions, routes: onlyIf };
      }
      return { level: L.n, status: 'gap', gap: country.levelNotes?.[L.n] ?? { kind: 'unknown', note: '' } };
    }
    return { level: L.n, ...options[0], options };
  });

  let top = -1;
  cells.forEach((c, i) => { if (c.status === 'open') top = i; });
  const next = cells.find((c, i) => i > top && c.status === 'locked') ?? null;

  let headline = null;
  for (const e of all) {
    if (e.status !== 'open') continue;
    const score = stayScore(e);
    if (!headline || score > headline.score) headline = { label: e.stay?.label ?? '', score, route: e.route, paperwork: e.paperwork };
  }

  const last = cells[4];
  const citizenship = last.status === 'open' ? { status: 'open', route: last.route }
    : last.status === 'later' ? { status: 'later', years: last.years, route: last.route }
    : null;

  return {
    code: country.code, name: country.name, region: country.region, country, citizen: false,
    cells, top, next, headline, citizenship,
    byId: Object.fromEntries(evals), // every evaluated route
    hidden, // routes that need a circumstance the visitor hasn't declared
  };
}

// Does time on route p count toward route target's time requirement t?
export function countsToward(p, t, target) {
  if (p.level >= target.level) return false;
  if (t.after.routes) return t.after.routes.includes(p.id);
  return p.level >= t.after.level && p.counts !== false;
}

// Every chain of routes that ends in citizenship and is usable with these
// passports (and declared circumstances), regardless of budget. Each path
// lists its steps with the year you reach them, the total one-off cost and
// the highest income it requires. Returns the fastest, the cheapest and the
// fastest one this visitor can afford today.
export function citizenshipPaths(country, profile, ctx) {
  const have = new Set(profile.circumstances ?? []);
  const usable = country.routes.filter((r) =>
    r.status !== 'closed'
    && (r.needs?.circumstances ?? []).every((c) => have.has(c))
    && isEligible(r, profile, ctx));

  const memo = new Map();
  const chains = (r) => {
    if (memo.has(r.id)) return memo.get(r.id);
    const t = r.needs?.time;
    let out;
    if (!t) out = [[{ route: r, at: 0 }]];
    else {
      out = [];
      for (const p of usable) {
        if (!countsToward(p, t, r)) continue;
        for (const chain of chains(p)) out.push([...chain, { route: r, at: chain.at(-1).at + t.years }]);
      }
    }
    memo.set(r.id, out);
    return out;
  };

  const all = usable
    .filter((r) => r.level === 5)
    .flatMap(chains)
    .map((steps) => {
      const cost = steps.reduce((s, x) => s + sum(x.route.needs?.budget ?? []), 0);
      const income = Math.max(0, ...steps.map((x) => x.route.needs?.income?.usd ?? x.route.needs?.income?.amount ?? 0));
      const pending = steps.some((x) => x.route.status === 'not-yet-open');
      const shortBudget = Math.max(0, cost - profile.budget);
      const shortIncome = Math.max(0, income - profile.income);
      return {
        steps, years: steps.at(-1).at, cost, income, pending, shortBudget, shortIncome,
        affordable: !pending && shortBudget === 0 && shortIncome === 0,
      };
    });

  const by = (...keys) => (a, b) => {
    for (const k of keys) if (a[k] !== b[k]) return a[k] - b[k];
    return 0;
  };
  const running = all.filter((p) => !p.pending);
  return {
    all,
    fastest: [...running].sort(by('years', 'cost', 'income'))[0] ?? null,
    cheapest: [...running].sort(by('cost', 'income', 'years'))[0] ?? null,
    affordable: running.filter((p) => p.affordable).sort(by('years', 'cost'))[0] ?? null,
  };
}

function compare(a, b) {
  if (RANK[a.status] !== RANK[b.status]) return RANK[b.status] - RANK[a.status];
  if (a.status === 'later' && a.years !== b.years) return a.years - b.years;
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (a.income !== b.income) return a.income - b.income;
  return stayMonths(b) - stayMonths(a);
}

const citizenYears = (c) => {
  if (c.citizen || c.citizenship?.status === 'open') return 0;
  return c.citizenship?.status === 'later' ? c.citizenship.years : Infinity;
};
const stayMonths = (e) => (e.stay?.months === null || e.stay?.months === undefined ? 9999 : e.stay.months);
const stayScore = (e) => e.route.level * 100000 + stayMonths(e);

// Countries are ranked by the longest stay open today (citizenship beats
// permanent beats residence...). Ties go to the faster road to citizenship,
// then to the name.
export function evaluateAll(data, profile, ctx = makeContext(data)) {
  const countries = data.countries
    .map((c) => evaluateCountry(c, profile, ctx))
    .sort((a, b) => {
      const sa = a.headline?.score ?? -1;
      const sb = b.headline?.score ?? -1;
      if (sa !== sb) return sb - sa;
      const ya = citizenYears(a);
      const yb = citizenYears(b);
      if (ya !== yb) return ya - yb;
      return a.name.localeCompare(b.name, 'en');
    });
  let bestScore = -1;
  for (const c of countries) if (c.headline && c.headline.score > bestScore) bestScore = c.headline.score;
  const winners = countries.filter((c) => c.headline && c.headline.score === bestScore);
  const best = winners.length ? { label: winners[0].headline.label, countries: winners.map((c) => c.name) } : null;
  return { countries, best };
}

// Which of the visitor's passports could be kept when naturalising?
export function passportsKept(route, profile, ctx) {
  if (!route.keepPassport) return null;
  const ok = expand(route.keepPassport.anyOf, ctx);
  return {
    keep: profile.passports.filter((p) => ok.has(p)),
    lose: profile.passports.filter((p) => !ok.has(p)),
  };
}

export { VISIT_VIA, RANK };
