import { LEVELS, VISIT_VIA, evaluateAll, makeContext, passportsKept } from './engine.js';

// Budget slider uses uneven steps: fine-grained where most people are,
// coarser at the top. People think "I have $50k", not in route names.
const BUDGET_STOPS = [
  ...range(0, 100000, 5000),
  ...range(125000, 500000, 25000),
  ...range(600000, 1000000, 100000),
  1250000, 1500000, 2000000,
];
const DEFAULTS = { budget: 50000, income: 4000 };
// Plain words for route conditions the three levers can't express.
const CIRCUMSTANCES = {
  'job-offer': 'a job',
  'own-business': 'your own business',
  'family-member': 'family',
  'spouse-of-citizen': 'a citizen spouse',
  study: 'studies',
  pension: 'a pension',
};
const MAX_PASSPORTS = 5;

const $ = (id) => document.getElementById(id);
const els = {
  chips: $('chips'),
  search: $('passport-search'),
  list: $('passport-list'),
  budget: $('budget'),
  budgetOut: $('budget-out'),
  income: $('income'),
  incomeOut: $('income-out'),
  banner: $('banner'),
  board: $('board'),
  note: $('data-note'),
};

let data;
let ctx;
let names;
const state = { passports: [], budget: DEFAULTS.budget, income: DEFAULTS.income };

init().catch((err) => {
  els.board.innerHTML = `<p class="empty-state">Could not load the data. Run <code>npm run build</code> and reload. (${esc(err.message)})</p>`;
});

async function init() {
  data = await fetch('data.json').then((r) => {
    if (!r.ok) throw new Error(`data.json ${r.status}`);
    return r.json();
  });
  ctx = makeContext(data);
  names = ctx.names;
  readUrl();
  setupControls();
  renderDataNote();
  render();
}

/* ---------- state <-> URL ---------- */

function readUrl() {
  const q = new URLSearchParams(location.search);
  const p = (q.get('p') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter((c) => names[c]);
  state.passports = p.length ? [...new Set(p)].slice(0, MAX_PASSPORTS) : [guessPassport()];
  const b = Number(q.get('b'));
  state.budget = q.has('b') && Number.isFinite(b) ? nearestStop(b) : DEFAULTS.budget;
  const i = Number(q.get('i'));
  state.income = q.has('i') && Number.isFinite(i) ? clamp(Math.round(i / 250) * 250, 0, 15000) : DEFAULTS.income;
}

function writeUrl() {
  // Built by hand so commas stay readable in shared links (?p=US,IN).
  const parts = [];
  if (state.passports.length) parts.push(`p=${state.passports.join(',')}`);
  parts.push(`b=${state.budget}`, `i=${state.income}`);
  history.replaceState(null, '', `${location.pathname}?${parts.join('&')}`);
}

// First guess from the browser's locale (e.g. nl-NL -> NL), else US.
function guessPassport() {
  for (const lang of navigator.languages ?? [navigator.language]) {
    const region = lang?.split('-')[1]?.toUpperCase();
    if (region && names[region]) return region;
  }
  return 'US';
}

/* ---------- controls ---------- */

function setupControls() {
  els.budget.max = BUDGET_STOPS.length - 1;
  els.budget.value = BUDGET_STOPS.indexOf(state.budget);
  els.budget.addEventListener('input', () => {
    state.budget = BUDGET_STOPS[Number(els.budget.value)];
    update();
  });
  els.income.value = state.income;
  els.income.addEventListener('input', () => {
    state.income = Number(els.income.value);
    update();
  });
  setupPicker();
}

function setupPicker() {
  let active = 0;
  let matches = [];

  const open = () => {
    const q = fold(els.search.value.trim());
    matches = data.passports
      .filter((p) => !state.passports.includes(p.code))
      .filter((p) => !q || fold(p.name).includes(q) || p.code.toLowerCase() === q)
      .sort((a, b) => (q ? Number(!fold(a.name).startsWith(q)) - Number(!fold(b.name).startsWith(q)) : 0))
      .slice(0, 8);
    active = 0;
    paint();
    els.list.hidden = false;
    els.search.setAttribute('aria-expanded', 'true');
  };
  const close = () => {
    els.list.hidden = true;
    els.search.setAttribute('aria-expanded', 'false');
    els.search.removeAttribute('aria-activedescendant');
  };
  const paint = () => {
    if (state.passports.length >= MAX_PASSPORTS) {
      els.list.innerHTML = `<li class="empty" role="option" aria-disabled="true">Up to ${MAX_PASSPORTS} passports</li>`;
      return;
    }
    els.list.innerHTML = matches.length
      ? matches.map((p, i) => `<li id="opt-${p.code}" role="option" data-code="${p.code}" aria-selected="${i === active}">${esc(p.name)}</li>`).join('')
      : '<li class="empty" role="option" aria-disabled="true">No match</li>';
    if (matches[active]) els.search.setAttribute('aria-activedescendant', `opt-${matches[active].code}`);
  };
  const pick = (code) => {
    if (!code || state.passports.includes(code) || state.passports.length >= MAX_PASSPORTS) return;
    state.passports.push(code);
    els.search.value = '';
    close();
    update();
  };

  els.search.addEventListener('focus', open);
  els.search.addEventListener('input', open);
  els.search.addEventListener('blur', () => setTimeout(close, 120));
  els.search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (els.list.hidden) open(); else { active = Math.min(active + 1, matches.length - 1); paint(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(matches[active]?.code); }
    else if (e.key === 'Escape') { close(); }
    else if (e.key === 'Backspace' && !els.search.value && state.passports.length) { state.passports.pop(); update(); open(); }
  });
  els.list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-code]');
    if (li) { e.preventDefault(); pick(li.dataset.code); }
  });
  els.chips.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-remove]');
    if (!btn) return;
    state.passports = state.passports.filter((c) => c !== btn.dataset.remove);
    update();
    els.search.focus();
  });
}

function update() {
  writeUrl();
  render();
}

/* ---------- rendering ---------- */

function render() {
  els.chips.innerHTML = state.passports
    .map((c) => `<span class="chip">${esc(names[c])}<button type="button" data-remove="${c}" aria-label="Remove ${esc(names[c])}">×</button></span>`)
    .join('');
  els.budgetOut.textContent = usd(state.budget);
  els.incomeOut.textContent = usd(state.income);

  if (!state.passports.length) {
    els.banner.innerHTML = '<span class="banner__label">Add a passport to see where you can stay</span>';
    els.board.innerHTML = '';
    return;
  }

  const profile = { passports: state.passports, budget: state.budget, income: state.income, circumstances: [] };
  const result = evaluateAll(data, profile, ctx);

  els.banner.innerHTML = result.best
    ? `<span class="banner__label">Your longest stay today</span>
       <span class="banner__value">${esc(result.best.label)}</span>
       <span class="banner__where">in ${esc(listJoin(result.best.countries))}</span>`
    : '<span class="banner__label">No entry found for these passports</span>';

  const header = `<div class="grid levels" aria-hidden="true"><span></span>${LEVELS.map((l) => `
    <div class="level"><span class="level__n">Level ${l.n}</span><span class="level__name">${l.name}</span><span class="level__hint">${l.hint}</span></div>`).join('')}</div>`;

  els.board.innerHTML = header + result.countries.map((c) => rowHtml(c, profile)).join('');
}

function rowHtml(c, profile) {
  // The next hurdle is shown in the grid (orange cell), not repeated here.
  const lines = [];
  if (c.citizen) lines.push('<span class="country__path">You hold this passport</span>');
  if (c.citizenship?.status === 'open') {
    lines.push(`<span class="country__path">${c.citizenship.route.needs?.budget ? 'Citizenship is within your budget' : 'Citizenship is open to you'}</span>`);
  } else if (c.citizenship?.status === 'later') {
    lines.push(`<span class="country__path">Citizen in about ${c.citizenship.years} years, if you live there</span>`);
  }

  const headline = c.headline
    ? `${esc(c.headline.label)}${c.headline.paperwork ? ` <span class="tag">${esc(c.headline.paperwork)}</span>` : ''}`
    : 'No entry';

  const cells = c.citizen
    ? '<div class="cell cell--open cell--citizen"><span class="cell__top">You are a citizen</span><span class="cell__via">Live and work without limits</span></div>'
    : c.cells.map((cell) => cellHtml(cell, c, profile)).join('');

  return `<article class="grid row" aria-label="${esc(c.name)}">
    <div class="country">
      <h2>${esc(c.name)}</h2>
      <span class="country__region">${esc(c.region)}</span>
      <span class="country__label">Longest stay today</span>
      <span class="country__headline">${headline}</span>
      ${lines.join('')}
    </div>
    ${cells}
  </article>`;
}

function cellHtml(cell, c, profile) {
  const level = LEVELS[cell.level - 1];
  const v = describe(cell, c, profile);
  return `<div class="cell cell--${v.look}">
    <span class="cell__level">Level ${level.n} · ${level.name}</span>
    ${v.tags.length ? `<div class="cell__tags">${v.tags.map((t) => `<span class="tag tag--${t.kind}"${t.title ? ` title="${esc(t.title)}"` : ''}>${esc(t.label)}</span>`).join('')}</div>` : ''}
    <span class="cell__top">${esc(v.top)}</span>
    ${v.mid ? `<span class="cell__mid">${esc(v.mid)}</span>` : ''}
    ${v.via ? `<span class="cell__via">${esc(v.via)}</span>` : ''}
    ${v.note ? `<span class="cell__note">${esc(v.note)}</span>` : ''}
  </div>`;
}

// Turns an engine cell into display text.
function describe(cell, c, profile) {
  if (cell.status === 'gap') {
    return { look: 'gap', tags: [], top: cell.gap.kind === 'none' ? 'No route found' : 'Data gap', via: cell.gap.note };
  }
  if (cell.status === 'conditional') {
    const needs = cell.conditions.map((k) => CIRCUMSTANCES[k] ?? k);
    return { look: 'gap', tags: [], top: `Only with ${listJoin(needs, 'or')}`, via: 'Budget and income alone don\'t open this' };
  }
  const r = cell.route;
  const tags = [];
  const isShortcut = r.level >= 4 && !r.needs?.time && r.type !== 'free-movement';
  const noClock = r.level === 2 && r.counts === false && r.type !== 'free-movement';
  let note = r.note ?? '';

  if (cell.status === 'open' || cell.status === 'locked' || cell.status === 'pending') {
    if (isShortcut) tags.push({ kind: 'shortcut', label: 'Shortcut' });
    if (noClock) tags.push({ kind: 'muted', label: "Doesn't count", title: "Time on this visa doesn't count toward permanent residence or citizenship" });
  }

  const kept = passportsKept(r, profile, ctx);
  if (kept && (cell.status === 'open' || cell.status === 'later')) {
    if (!kept.lose.length) note = `You can keep your ${listJoin(kept.keep.map((p) => names[p]))} passport`;
    else if (!kept.keep.length) note = 'You would have to give up your current passport';
    else note = `You keep ${listJoin(kept.keep.map((p) => names[p]))}, but give up ${listJoin(kept.lose.map((p) => names[p]))}`;
  }

  switch (cell.status) {
    case 'open': {
      let via = r.name;
      if (cell.visit) {
        via = cell.visit.kind === 'visa' && r.visit?.visaLabel ? r.visit.visaLabel : VISIT_VIA[cell.visit.kind];
        if (cell.paperwork) {
          tags.push({ kind: 'muted', label: cell.paperwork });
          note = r.visit?.visaNote ?? note;
        }
      }
      return { look: 'open', tags, top: cell.stay?.label ?? '', via, note };
    }
    case 'later': {
      const from = r.needs?.time?.after?.routes && cell.from ? `Clock starts with ${cell.from.name}` : '';
      return { look: 'later', tags, top: `+${cell.years} ${cell.years === 1 ? 'yr' : 'yrs'}: ${cell.stay?.label ?? ''}`, via: r.name, note: note || from };
    }
    case 'pending':
      tags.unshift({ kind: 'pending', label: 'Not open yet' });
      return { look: 'later', tags, top: cell.stay?.label ?? '', via: r.name, note };
    case 'locked': {
      const isNext = c.next === cell;
      const after = cell.years > 0 ? `After ${cell.years} yrs of residence. ` : '';
      return { look: isNext ? 'next' : 'locked', tags, top: needText(cell), mid: shortText(cell), via: r.name, note: after + note };
    }
    case 'blocked':
      return { look: 'locked', tags, top: 'Needs the level before', via: r.name, note };
    case 'ineligible':
      return {
        look: 'locked', tags,
        top: cell.visit ? 'No entry' : 'Not for your passport',
        via: cell.visit ? VISIT_VIA[cell.visit.kind] : r.name,
        note: r.eligible?.anyOf ? note : '',
      };
    case 'closed':
      return { look: 'locked', tags, top: `Closed ${fmtDate(r.closedOn)}`, via: r.name, note };
    default:
      return { look: 'locked', tags, top: '', via: r.name, note };
  }
}

function needText(cell) {
  const parts = [];
  if (cell.cost) parts.push(usd(cell.cost));
  if (cell.income) parts.push(`${usd(cell.income)}/month`);
  return `Needs ${parts.join(' + ')}`;
}

function shortText(cell) {
  const parts = [];
  if (cell.shortBudget > 0) parts.push(usd(cell.shortBudget));
  if (cell.shortIncome > 0) parts.push(`${usd(cell.shortIncome)}/month`);
  return `${parts.join(' and ')} short`;
}

function renderDataNote() {
  const eur = data.fx.usdPer.EUR;
  const visits = data.visitsMeta?.upstreamUpdated;
  els.note.textContent = [
    `Draft data, reviewed ${fmtDate(data.reviewed.newest)}.`,
    `Euro amounts converted at €1 = $${eur.toFixed(4)} (ECB, ${fmtDate(data.fx.date)}) and rounded to $100.`,
    visits ? `Visit rules from the Passport Index dataset (updated ${fmtDate(visits)}).` : '',
    'Not legal advice. Check official sources before you apply.',
  ].filter(Boolean).join(' ');
}

/* ---------- helpers ---------- */

function usd(n) {
  return '$' + Math.round(n).toLocaleString('en-US');
}
function fmtDate(iso) {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function listJoin(items, word = 'and') {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function fold(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function range(from, to, step) {
  const out = [];
  for (let v = from; v <= to; v += step) out.push(v);
  return out;
}
function nearestStop(v) {
  return BUDGET_STOPS.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), BUDGET_STOPS[0]);
}
function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
