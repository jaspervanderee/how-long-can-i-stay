// Country page: the full route map for one country, personalised to the
// visitor's passports, budget and income.
import { LEVELS, RANK, VISIT_VIA, citizenshipPaths, evaluateCountry, makeContext, parseVisit, passportsKept } from './engine.js';
import {
  CIRCUMSTANCES, dataNote, esc, fmtDate, listJoin, loadData, money, mountControls, plural, readState,
  shortText, stateQuery, toProfile, usd,
} from './ui.js';

const code = document.body.dataset.country;
const $ = (id) => document.getElementById(id);
const els = { back: $('back'), controls: $('controls'), banner: $('banner'), road: $('road'), ladder: $('ladder'), note: $('data-note') };

let data;
let ctx;
let state;
let country;

init().catch((err) => {
  els.ladder.innerHTML = `<p class="empty-state">Could not load the data. Run <code>npm run build</code> and reload. (${esc(err.message)})</p>`;
});

async function init() {
  data = await loadData();
  ctx = makeContext(data);
  country = data.countries.find((c) => c.code === code);
  if (!country) throw new Error(`Unknown country ${code}`);
  state = readState(ctx.names);
  mountControls(els.controls, { passports: data.passports, names: ctx.names, state, onChange: render });
  els.note.textContent = dataNote(data);
  render();
}

function render() {
  els.back.href = `/?${stateQuery(state)}`;
  if (!state.passports.length) {
    els.banner.innerHTML = '<span class="banner__label">Add a passport to see which routes are open to you</span>';
    els.road.innerHTML = '';
    els.ladder.innerHTML = ladderHtml(null, null);
    return;
  }
  const profile = toProfile(state);
  const result = evaluateCountry(country, profile, ctx);
  els.banner.innerHTML = bannerHtml(result);
  els.road.innerHTML = result.citizen ? '' : roadHtml(result, citizenshipPaths(country, profile, ctx));
  els.ladder.innerHTML = ladderHtml(result, profile);
}

/* ---------- summary ---------- */

function bannerHtml(r) {
  if (r.citizen) {
    return `<span class="banner__label">You hold a passport of ${esc(country.name)}</span><span class="banner__value">Stay for life</span>`;
  }
  const head = `<span class="banner__label">Your longest stay today</span>
    <span class="banner__value">${esc(r.headline?.label ?? 'No entry')}</span>`;
  const next = r.next ? `<span class="banner__where">Next hurdle: ${esc(r.next.route.name)}, ${esc(shortText(r.next))}</span>` : '';
  return head + next;
}

/* ---------- road to citizenship ---------- */

function roadHtml(r, paths) {
  const title = country.demonym ? `Your road to a ${country.demonym} passport` : 'Your road to citizenship';
  const shown = [];
  const add = (label, path, look) => {
    if (path && !shown.some((s) => s.path === path)) shown.push({ label, path, look });
  };
  if (paths.affordable) {
    add('Open to you', paths.affordable, 'open');
    add('Fastest way', paths.fastest, 'plain');
  } else {
    add('Cheapest way', paths.cheapest, 'plain');
    add('Fastest way', paths.fastest, 'plain');
  }

  let body;
  if (shown.length) {
    body = `<div class="paths">${shown.map(pathHtml).join('')}</div>
      <p class="road__foot">Waiting times assume you live in ${esc(country.name)} the whole time. Rules and amounts are explained per route below.</p>`;
  } else {
    const conditional = r.hidden.some((x) => x.level >= 3);
    body = `<p class="road__none">No route to citizenship is open to your passports${conditional ? ' with budget and income alone. Some routes need a job, family or a business there.' : '.'}</p>`;
  }
  return `<div class="section-head"><h2 id="road-title">${esc(title)}</h2></div>${body}`;
}

function pathHtml({ label, path, look }) {
  const total = [
    path.cost ? `${usd(path.cost)} one-off` : 'No investment needed',
    path.income ? `${usd(path.income)}/month income` : '',
    path.years ? plural(path.years, 'year') : 'right away',
  ].filter(Boolean).join(' · ');

  const steps = path.steps.map((s) => {
    const level = LEVELS[s.route.level - 1];
    const cost = sumBudget(s.route);
    return `<li class="step">
      <span class="step__when">${s.at ? `After ${plural(s.at, 'year')}` : 'Today'}</span>
      <span class="step__level">${esc(level.name)}</span>
      <span class="step__name">${esc(s.route.name)}</span>
      ${cost ? `<span class="step__cost">${usd(cost)}</span>` : ''}
    </li>`;
  }).join('');

  const gap = path.affordable
    ? '<p class="path__gap path__gap--ok">Within your budget and income</p>'
    : `<p class="path__gap">You are ${esc(shortText(path))}</p>`;

  return `<article class="path path--${look}">
    <header class="path__head"><span class="path__label">${esc(label)}</span><span class="path__total">${esc(total)}</span></header>
    <ol class="path__steps">${steps}</ol>
    ${gap}
  </article>`;
}

/* ---------- every route, level by level ---------- */

const STATUS_RANK = { ...RANK, conditional: 2.5, none: 0 };

function ladderHtml(r, profile) {
  const hiddenIds = new Set((r?.hidden ?? []).map((x) => x.id));
  return `<div class="section-head"><h2>Every route, level by level</h2>
      <p>${plural(country.routes.length, 'route')}, including closed ones. Checked ${fmtDate(country.reviewed)}.</p></div>
    ${country.notes ? `<p class="callout"><strong>Recent change.</strong> ${esc(country.notes)}</p>` : ''}
    ${LEVELS.map((L) => {
      const items = country.routes
        .filter((x) => x.level === L.n)
        .map((x) => ({ route: x, e: r?.byId?.[x.id] ?? null, status: r?.byId?.[x.id]?.status ?? (hiddenIds.has(x.id) ? 'conditional' : 'none') }))
        .sort((a, b) => (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || (sumBudget(a.route) - sumBudget(b.route)));
      const gap = country.levelNotes?.[L.n];
      const body = items.length
        ? items.map((i) => routeHtml({ ...i, isNext: r?.next?.route.id === i.route.id }, profile)).join('')
        : `<article class="route route--gap"><h3 class="route__name">${gap?.kind === 'none' ? 'No route found' : 'Not researched yet'}</h3>${gap?.note ? `<p class="route__stay">${esc(gap.note)}</p>` : ''}</article>`;
      return `<section class="rung" id="level-${L.n}">
        <div class="rung__rail" aria-hidden="true"><span class="rung__n">${L.n}</span></div>
        <div class="rung__body">
          <header class="rung__head"><h3>${esc(L.name)}</h3><span class="rung__hint">${esc(L.hint)}</span></header>
          <div class="routes">${body}</div>
        </div>
      </section>`;
    }).join('')}`;
}

function routeHtml({ route: x, e, status, isNext }, profile) {
  const st = statusView(x, e, status, isNext);
  const isShortcut = x.level >= 4 && !x.needs?.time && x.type !== 'free-movement';
  const stay = x.type === 'visit' ? (e?.stay?.label ?? 'Depends on your passport') : x.stay?.label;

  const needs = [
    ...visitLines(x, e),
    ...budgetLines(x),
    ...incomeLines(x),
    ...timeLines(x),
    ...eligibilityLines(x),
    ...circumstanceLines(x),
  ];
  const hurdles = (x.hurdles ?? []).map((h) => `<li>${esc(h)}</li>`).join('');
  // Short notes are written for the front page; skip them when the hurdles
  // already say the same thing.
  const note = x.note && !x.hurdles?.length ? `<p class="route__note">${esc(x.note)}</p>` : '';

  return `<article class="route route--${st.look}">
    <div class="route__top">
      ${st.label ? `<span class="pill pill--${st.look}">${esc(st.label)}</span>` : ''}
      ${isShortcut ? '<span class="tag tag--shortcut">Shortcut</span>' : ''}
    </div>
    <h4 class="route__name">${esc(x.name)}</h4>
    ${stay ? `<p class="route__stay">${esc(stay)}</p>` : ''}
    ${needs.length ? `<ul class="route__needs">${needs.join('')}</ul>` : ''}
    ${hurdles ? `<p class="route__sub">Also required</p><ul class="route__hurdles">${hurdles}</ul>` : ''}
    ${clockLine(x, profile, e)}
    ${note}
    ${sourcesHtml(x)}
  </article>`;
}

// Only the visitor's next hurdle is orange; other unaffordable routes stay grey.
function statusView(x, e, status, isNext) {
  if (x.status === 'not-yet-open' && (status === 'locked' || status === 'pending')) {
    return { label: status === 'locked' ? `Not open yet · ${shortText(e)}` : 'Not open yet', look: 'pending' };
  }
  switch (status) {
    case 'open': return { label: 'Open to you', look: 'open' };
    case 'later': return { label: `In ${plural(e.years, 'year')}`, look: 'later' };
    case 'locked': return { label: isNext ? `Next hurdle · ${shortText(e)}` : shortText(e), look: isNext ? 'next' : 'locked' };
    case 'blocked': return { label: 'Needs an earlier step', look: 'locked' };
    case 'ineligible': return { label: 'Not for your passport', look: 'locked' };
    case 'closed': return { label: `Closed ${fmtDate(x.closedOn)}`, look: 'closed' };
    case 'conditional': return { label: `Only with ${listJoin(x.needs.circumstances.map((c) => CIRCUMSTANCES[c] ?? c), 'or')}`, look: 'locked' };
    default: return { label: '', look: 'plain' };
  }
}

function visitLines(x, e) {
  if (x.type !== 'visit') return [];
  const lines = [];
  if (e?.visit) {
    const via = e.visit.kind === 'visa' && x.visit?.visaLabel ? x.visit.visaLabel : VISIT_VIA[e.visit.kind];
    lines.push(`<li><span>With your ${esc(ctx.names[e.visit.passport])} passport</span><strong>${esc(via)}</strong></li>`);
    if (e.paperwork && x.visit?.visaNote) lines.push(`<li class="route__basis">${esc(x.visit.visaNote)}</li>`);
  }
  const counts = { free: 0, evisa: 0, visa: 0, none: 0 };
  for (const v of Object.values(ctx.visits[country.code] ?? {})) {
    const k = parseVisit(v).kind;
    if (k === 'free' || k === 'voa' || k === 'eta') counts.free++;
    else if (k in counts) counts[k]++;
  }
  const parts = [`${counts.free} passports can visit without a visa`];
  if (counts.evisa) parts.push(`${counts.evisa} need an eVisa`);
  if (counts.visa) parts.push(`${counts.visa} need a visa first`);
  lines.push(`<li class="route__basis">${esc(listJoin(parts))}.</li>`);
  return lines;
}

function budgetLines(x) {
  const items = x.needs?.budget ?? [];
  const lines = items.map((i) => `<li><span>${esc(i.label)}</span><strong>${usd(i.usd ?? i.amount)}${i.currency !== 'USD' ? ` <em>${esc(money(i.amount, i.currency))}</em>` : ''}</strong></li>`);
  if (items.length > 1) lines.push(`<li class="route__total"><span>Total, one-off</span><strong>${usd(sumBudget(x))}</strong></li>`);
  return lines;
}

function incomeLines(x) {
  const inc = x.needs?.income;
  if (!inc) return [];
  return [
    `<li><span>Monthly income of at least</span><strong>${usd(inc.usd ?? inc.amount)}${inc.currency !== 'USD' ? ` <em>${esc(money(inc.amount, inc.currency))}</em>` : ''}</strong></li>`,
    inc.basis ? `<li class="route__basis">${esc(inc.basis)}</li>` : '',
  ].filter(Boolean);
}

function timeLines(x) {
  const t = x.needs?.time;
  if (!t) return [];
  let text;
  if (t.after.routes) {
    const names = t.after.routes.map((id) => country.routes.find((r) => r.id === id)?.name).filter(Boolean);
    text = `${plural(t.years, 'year')} on ${listJoin(names, 'or')} first`;
  } else {
    text = `${plural(t.years, 'year')} of ${LEVELS[t.after.level - 1].name.toLowerCase()} first`;
  }
  return [`<li><span>${esc(text)}</span></li>`];
}

function eligibilityLines(x) {
  const e = x.eligible;
  if (!e) return [];
  const label = (ref) => (ref.startsWith('@') ? data.groups[ref.slice(1)]?.name ?? ref : ctx.names[ref] ?? ref);
  const lines = [];
  if (e.anyOf) lines.push(`<li><span>Only for citizens of ${esc(listJoin(e.anyOf.map(label), 'or'))}</span></li>`);
  if (e.noneOf) lines.push(`<li><span>Not for citizens of ${esc(listJoin(e.noneOf.map(label), 'or'))}</span></li>`);
  return lines;
}

function circumstanceLines(x) {
  const c = x.needs?.circumstances;
  if (!c?.length) return [];
  return [`<li><span>Only with ${esc(listJoin(c.map((k) => CIRCUMSTANCES[k] ?? k), 'or'))}</span></li>`];
}

// Does time here count toward the next level? For citizenship: which
// passports can be kept.
function clockLine(x, profile, e) {
  if (x.level === 5) {
    if (!x.keepPassport) return '';
    const general = `Dual citizenship allowed with ${x.keepPassport.label ?? 'some countries'}.`;
    const kept = profile && e ? passportsKept(x, profile, ctx) : null;
    let personal = '';
    if (kept) {
      const names = (list) => listJoin(list.map((p) => ctx.names[p]));
      if (!kept.lose.length) personal = `You can keep your ${names(kept.keep)} passport. `;
      else if (!kept.keep.length) personal = `You would have to give up your ${names(kept.lose)} passport. `;
      else personal = `You keep ${names(kept.keep)}, but give up ${names(kept.lose)}. `;
    }
    return `<p class="route__clock">${esc(personal + general)}</p>`;
  }
  if (x.level === 1 || x.status === 'closed' || (x.type === 'free-movement' && x.level < 3)) return '';
  const next = x.level === 4 ? 'citizenship' : 'permanent residence';
  return x.counts
    ? `<p class="route__clock route__clock--yes">Time here counts toward ${next}</p>`
    : `<p class="route__clock route__clock--no">Time here doesn't count toward ${next}</p>`;
}

const CONFIDENCE = { high: 'Verified', medium: 'Partly verified', low: 'Sources conflict', unverified: 'Not checked yet' };
const KIND = { official: 'Official', law: 'Law', dataset: 'Dataset', secondary: 'Secondary' };

function sourcesHtml(x) {
  const links = (x.sources ?? [])
    .map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a> <span class="route__kind">${KIND[s.kind] ?? s.kind}</span></li>`)
    .join('');
  return `<footer class="route__sources">
    <p><span class="confidence confidence--${x.confidence}">${CONFIDENCE[x.confidence] ?? x.confidence}</span>${x.checked ? ` · checked ${fmtDate(x.checked)}` : ''}</p>
    ${links ? `<ul>${links}</ul>` : ''}
  </footer>`;
}

function sumBudget(x) {
  return (x.needs?.budget ?? []).reduce((s, i) => s + (i.usd ?? i.amount), 0);
}
