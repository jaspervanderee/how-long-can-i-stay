# How long can I stay?

Every legal way to stay in a country, from a short visit to citizenship. A visitor enters their passports, a one-off budget and a monthly income (both in USD). For each country they see how long they can stay today and their next hurdle.

Status: front page working for 3 starter countries (Latvia, Panama, São Tomé and Príncipe). First country page: [/latvia/](http://localhost:4321/latvia/).

## Country pages

Set `"page": true` in a country file and the build writes `public/<slug>/index.html` from [templates/country.html](templates/country.html), with its own title and description for search engines. [public/country.js](public/country.js) fills it from `data.json`:

- **Your road to a passport:** every chain of routes that ends in citizenship (`citizenshipPaths` in the engine), showing the one you can afford, the cheapest and the fastest.
- **Every route, level by level:** all routes including closed ones and ones that need a job or family. Each shows costs (USD and original currency), income rules, waiting time, who it's for, whether time there counts toward the next level, extra requirements and its sources.

## Run it

Needs Node 20 or newer. There are no dependencies to install.

```bash
npm run dev        # build data, serve public/ at http://localhost:4321
npm test           # engine scenario tests (run after a build)
npm run refresh    # fetch FX + visit data, rebuild, print the review queue
```

## How it is put together

```
data/
  countries/XX.json   curated routes, one file per country (edit these)
  groups.json         passport groups: EU, NATO, Panama Friendly Nations...
  passports.json      generated: 199 passports for the picker
  visits.json         generated: visit rule for every passport x destination
  visits-meta.json    generated: where visit data came from, how old it is
  fx.json             generated: ECB rates, USD per unit of currency
  raw/                untouched upstream downloads, kept so diffs show changes
  watchlist.txt       generated (not committed): every source URL, for a page-change monitor
scripts/
  fetch-fx.mjs        ECB euro reference rates (daily, free, no key)
  fetch-visits.mjs    Passport Index dataset, prints changes for covered countries
  build.mjs           validates data/, converts to USD, writes public/data.json
  check.mjs           review queue: stale, unverified, low-confidence routes
  serve.mjs           local static server
public/               the website (static: any host or the VPS can serve it;
                      data.json and country folders are built, not committed)
  engine.js           pure logic: profile + routes -> 5 levels, paths to citizenship
  ui.js               shared controls (passports, budget, income), URL state, helpers
  app.js              front page
  country.js          country pages
templates/
  country.html        page shell the build copies to /<slug>/
tests/                scenario tests against the real data
```

The site is static. All logic runs in the browser from `public/data.json`, so hosting costs nothing and scales to every country. Visitor choices go into the URL (`?p=US,IN&b=300000&i=4000`), so every result can be shared.

## The data model

Each country file lists routes. A route is one legal way to hold a status:

| Field | Meaning |
|---|---|
| `level` | 1 Visit, 2 Long stay, 3 Residence, 4 Permanent, 5 Citizen |
| `type` | visit, remote-work, investment, property, deposit, donation, employment, retirement, family, ancestry, residence-time, naturalisation, free-movement |
| `status` | `open` (default), `not-yet-open`, `closed` (+ `closedOn`), so dead ends stay on record |
| `eligible` | `anyOf` / `noneOf` passport codes or `@GROUP`s |
| `needs.budget` | one-off items in their **original currency** (`kind`: investment, property, deposit, donation, fee) |
| `needs.income` | monthly income in original currency, plus the `basis` (e.g. "2.5 × average wage") |
| `needs.time` | `{ years, after: { level } }` or `{ years, after: { routes: [...] } }` |
| `needs.circumstances` | non-lever conditions (pension, spouse-of-citizen, job-offer). Hidden until the visitor declares them |
| `counts` | does time on this route count toward the next level's clock? (nomad visas usually don't) |
| `keepPassport` | for citizenship: which passports may be kept |
| `hurdles` | plain-text conditions, to become typed hurdles later |
| `sources`, `checked`, `confidence`, `review` | provenance: every route says where it came from, when it was checked and what still needs verifying |

The engine works out each route's status for the visitor: open, later (after N years), pending (not open yet), locked (shows the shortfall), blocked (needs an earlier level), ineligible or closed. For each level it picks the best option: open first, then soonest, then cheapest. Time accumulates along the cheapest reachable chain. For example, Panama reforestation at $100k leads to permanent residence in 2 years and citizenship in 7.

## Data sources and freshness

| What | Source | How it refreshes |
|---|---|---|
| Visits (199 × 199) | [imorte/passport-index-data](https://github.com/imorte/passport-index-data), MIT, successor of the archived ilyankou dataset | `npm run fetch:visits`; upstream last updated Feb 2026, so spot-check covered countries |
| FX | [ECB euro reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) | `npm run fetch:fx`, daily |
| Citizenship checklist | [GLOBALCIT Citizenship Law Dataset v3](https://globalcit.eu/globalcit-citizenship-law-dataset/) (CC BY 4.0, laws at 1 Jan 2024) | one-off seed per country, then verify against current law |
| Residence, nomad, investment routes | official immigration sites + law texts, cross-checked with law-firm and news updates | `data/watchlist.txt` → page-change monitor → human review |

### Automation

- **Nightly refresh** ([.github/workflows/refresh.yml](.github/workflows/refresh.yml)): runs at 05:30 UTC on GitHub Actions. It fetches exchange rates and visit rules, validates, builds and tests, then commits any data changes straight to `main`. Nobody has to approve anything. If a step fails, nothing is committed and GitHub emails the repo owner. The commit message lists every visit-rule change for covered countries.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)): every push and pull request must validate and pass the tests.

Planned, not built yet:

- **Page monitor:** self-hosted [changedetection.io](https://github.com/dgtlmoon/changedetection.io) on the VPS, watching every URL that `npm run check` writes to `data/watchlist.txt`.
- **News triage:** RSS from IMI Daily, Fragomen alerts and official press pages, filtered by covered countries.
- **Visit rules from official lists:** the Passport Index dataset was last scraped in Feb 2026. For each covered destination, its official visa-exemption list (e.g. the EU's Schengen list for Latvia) should override it.

## Licence

Code: [MIT](LICENSE). Curated data in `data/`: [CC BY 4.0](data/LICENSE.md). Third-party data keeps its own terms, listed in [data/LICENSE.md](data/LICENSE.md).
