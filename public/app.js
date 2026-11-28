// Front page: every country as a row of five levels.
import { LEVELS, VISIT_VIA, evaluateAll, makeContext, passportsKept } from './engine.js';
import {
  CIRCUMSTANCES, dataNote, esc, fmtDate, listJoin, loadData, mountControls, readState, shortText,
  stateQuery, toProfile, usd,
} from './ui.js';

const $ = (id) => document.getElementById(id);
const els = { controls: $('controls'), banner: $('banner'), board: $('board'), note: $('data-note') };

let data;
let ctx;
let state;

init().catch((err) => {
  els.board.innerHTML = `<p class="empty-state">Could not load the data. Run <code>npm run build</code> and reload. (${esc(err.message)})</p>`;
});

async function init() {
  data = await loadData();
  ctx = makeContext(data);
  state = readState(ctx.names);
  mountControls(els.controls, { passports: data.passports, names: ctx.names, state, onChange: render });
  els.note.textContent = dataNote(data);
  render();
}

function render() {
  if (!state.passports.length) {
    els.banner.innerHTML = '<span class="banner__label">Add a passport to see where you can stay</span>';
    els.board.innerHTML = '';
    return;
  }

  const profile = toProfile(state);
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

  const page = c.country.page ? `/${c.country.slug}/?${stateQuery(state)}` : null;
  const title = page ? `<a class="country__link" href="${page}">${esc(c.name)}</a>` : esc(c.name);

  return `<article class="grid row" aria-label="${esc(c.name)}">
    <div class="country">
      <h2>${title}</h2>
      <span class="country__region">${esc(c.region)}</span>
      <span class="country__label">Longest stay today</span>
      <span class="country__headline">${headline}</span>
      ${lines.join('')}
      ${page ? `<a class="country__more" href="${page}">See every route →</a>` : ''}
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
    if (!kept.lose.length) note = `You can keep your ${listJoin(kept.keep.map((p) => ctx.names[p]))} passport`;
    else if (!kept.keep.length) note = 'You would have to give up your current passport';
    else note = `You keep ${listJoin(kept.keep.map((p) => ctx.names[p]))}, but give up ${listJoin(kept.lose.map((p) => ctx.names[p]))}`;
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
