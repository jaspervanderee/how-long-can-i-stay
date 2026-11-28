// Shared by the front page and the country pages: loading data, the three
// controls (passports, budget, income), URL state and text helpers.

// Budget slider uses uneven steps: fine-grained where most people are,
// coarser at the top. People think "I have $50k", not in route names.
export const BUDGET_STOPS = [
  ...range(0, 100000, 5000),
  ...range(125000, 500000, 25000),
  ...range(600000, 1000000, 100000),
  1250000, 1500000, 2000000,
];
export const DEFAULTS = { budget: 50000, income: 4000 };
export const MAX_PASSPORTS = 5;

// Plain words for route conditions the three levers can't express.
export const CIRCUMSTANCES = {
  'job-offer': 'a job',
  'own-business': 'your own business',
  'family-member': 'family',
  'spouse-of-citizen': 'a citizen spouse',
  study: 'studies',
  pension: 'a pension',
};

export async function loadData() {
  const res = await fetch('/data.json');
  if (!res.ok) throw new Error(`data.json ${res.status}`);
  return res.json();
}

/* ---------- state <-> URL ---------- */

export function readState(names) {
  const q = new URLSearchParams(location.search);
  const p = (q.get('p') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter((c) => names[c]);
  const b = Number(q.get('b'));
  const i = Number(q.get('i'));
  return {
    passports: p.length ? [...new Set(p)].slice(0, MAX_PASSPORTS) : [guessPassport(names)],
    budget: q.has('b') && Number.isFinite(b) ? nearestStop(b) : DEFAULTS.budget,
    income: q.has('i') && Number.isFinite(i) ? clamp(Math.round(i / 250) * 250, 0, 15000) : DEFAULTS.income,
  };
}

// Built by hand so commas stay readable in shared links (?p=US,IN).
export function stateQuery(state) {
  const parts = [];
  if (state.passports.length) parts.push(`p=${state.passports.join(',')}`);
  parts.push(`b=${state.budget}`, `i=${state.income}`);
  return parts.join('&');
}

export function writeState(state) {
  history.replaceState(null, '', `${location.pathname}?${stateQuery(state)}`);
}

export function toProfile(state) {
  return { passports: state.passports, budget: state.budget, income: state.income, circumstances: [] };
}

// First guess from the browser's locale (e.g. nl-NL -> NL), else US.
function guessPassport(names) {
  for (const lang of navigator.languages ?? [navigator.language]) {
    const region = lang?.split('-')[1]?.toUpperCase();
    if (region && names[region]) return region;
  }
  return 'US';
}

/* ---------- controls ---------- */

const CONTROLS_HTML = `
  <div class="card card--passports">
    <span class="card__label" id="passport-label">Your passports</span>
    <div class="chips" data-ref="chips" aria-live="polite"></div>
    <div class="picker">
      <input data-ref="search" type="text" role="combobox" aria-labelledby="passport-label" aria-expanded="false" aria-controls="passport-list" aria-autocomplete="list" placeholder="Add a passport" autocomplete="off" spellcheck="false">
      <ul id="passport-list" data-ref="list" class="picker__list" role="listbox" aria-labelledby="passport-label" hidden></ul>
    </div>
    <span class="card__hint">Add every passport you hold</span>
  </div>
  <div class="card">
    <div class="card__head">
      <label for="budget" class="card__label">One-off budget</label>
      <output data-ref="budgetOut" for="budget" class="card__value"></output>
    </div>
    <input id="budget" data-ref="budget" type="range" min="0" step="1">
    <span class="card__hint">Money you can invest, donate or put into property</span>
  </div>
  <div class="card">
    <div class="card__head">
      <label for="income" class="card__label">Monthly income from abroad</label>
      <output data-ref="incomeOut" for="income" class="card__value"></output>
    </div>
    <input id="income" data-ref="income" type="range" min="0" max="15000" step="250">
    <span class="card__hint">Remote salary or client income, before tax</span>
  </div>`;

// Renders the three controls into `container` and calls onChange() after
// every edit. The state object is mutated in place.
export function mountControls(container, { passports, names, state, onChange }) {
  container.innerHTML = CONTROLS_HTML;
  const el = Object.fromEntries([...container.querySelectorAll('[data-ref]')].map((n) => [n.dataset.ref, n]));

  const paintValues = () => {
    el.chips.innerHTML = state.passports
      .map((c) => `<span class="chip">${esc(names[c])}<button type="button" data-remove="${c}" aria-label="Remove ${esc(names[c])}">×</button></span>`)
      .join('');
    el.budgetOut.textContent = usd(state.budget);
    el.incomeOut.textContent = usd(state.income);
  };
  const changed = () => {
    writeState(state);
    paintValues();
    onChange();
  };

  el.budget.max = BUDGET_STOPS.length - 1;
  el.budget.value = BUDGET_STOPS.indexOf(state.budget);
  el.budget.addEventListener('input', () => {
    state.budget = BUDGET_STOPS[Number(el.budget.value)];
    changed();
  });
  el.income.value = state.income;
  el.income.addEventListener('input', () => {
    state.income = Number(el.income.value);
    changed();
  });

  // Passport combobox
  let active = 0;
  let matches = [];
  const open = () => {
    const q = fold(el.search.value.trim());
    matches = passports
      .filter((p) => !state.passports.includes(p.code))
      .filter((p) => !q || fold(p.name).includes(q) || p.code.toLowerCase() === q)
      .sort((a, b) => (q ? Number(!fold(a.name).startsWith(q)) - Number(!fold(b.name).startsWith(q)) : 0))
      .slice(0, 8);
    active = 0;
    paintList();
    el.list.hidden = false;
    el.search.setAttribute('aria-expanded', 'true');
  };
  const close = () => {
    el.list.hidden = true;
    el.search.setAttribute('aria-expanded', 'false');
    el.search.removeAttribute('aria-activedescendant');
  };
  const paintList = () => {
    if (state.passports.length >= MAX_PASSPORTS) {
      el.list.innerHTML = `<li class="empty" role="option" aria-disabled="true">Up to ${MAX_PASSPORTS} passports</li>`;
      return;
    }
    el.list.innerHTML = matches.length
      ? matches.map((p, i) => `<li id="opt-${p.code}" role="option" data-code="${p.code}" aria-selected="${i === active}">${esc(p.name)}</li>`).join('')
      : '<li class="empty" role="option" aria-disabled="true">No match</li>';
    if (matches[active]) el.search.setAttribute('aria-activedescendant', `opt-${matches[active].code}`);
  };
  const pick = (code) => {
    if (!code || state.passports.includes(code) || state.passports.length >= MAX_PASSPORTS) return;
    state.passports.push(code);
    el.search.value = '';
    close();
    changed();
  };

  el.search.addEventListener('focus', open);
  el.search.addEventListener('input', open);
  el.search.addEventListener('blur', () => setTimeout(close, 120));
  el.search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (el.list.hidden) open(); else { active = Math.min(active + 1, matches.length - 1); paintList(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); paintList(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(matches[active]?.code); }
    else if (e.key === 'Escape') { close(); }
    else if (e.key === 'Backspace' && !el.search.value && state.passports.length) { state.passports.pop(); changed(); open(); }
  });
  el.list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-code]');
    if (li) { e.preventDefault(); pick(li.dataset.code); }
  });
  el.chips.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-remove]');
    if (!btn) return;
    state.passports = state.passports.filter((c) => c !== btn.dataset.remove);
    changed();
    el.search.focus();
  });

  paintValues();
}

export function dataNote(data) {
  const eur = data.fx.usdPer.EUR;
  const visits = data.visitsMeta?.upstreamUpdated;
  return [
    `Draft data, reviewed ${fmtDate(data.reviewed.newest)}.`,
    `Euro amounts converted at €1 = $${eur.toFixed(4)} (ECB, ${fmtDate(data.fx.date)}) and rounded to $100.`,
    visits ? `Visit rules from the Passport Index dataset (updated ${fmtDate(visits)}).` : '',
    'Not legal advice. Check official sources before you apply.',
  ].filter(Boolean).join(' ');
}

/* ---------- text helpers ---------- */

export function usd(n) {
  return '$' + Math.round(n).toLocaleString('en-US');
}
export function money(amount, currency) {
  const symbol = { USD: '$', EUR: '€', GBP: '£' }[currency];
  const n = Math.round(amount).toLocaleString('en-US');
  return symbol ? `${symbol}${n}` : `${n} ${currency}`;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export function listJoin(items, word = 'and') {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;
}
export function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
export function shortText(e) {
  const parts = [];
  if (e.shortBudget > 0) parts.push(usd(e.shortBudget));
  if (e.shortIncome > 0) parts.push(`${usd(e.shortIncome)}/month`);
  return `${parts.join(' and ')} short`;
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
