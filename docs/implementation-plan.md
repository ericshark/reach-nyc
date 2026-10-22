# Reach — product and implementation plan (New York City first)

Status: approved by the owner on October 21, 2026 (America/New_York). Implementation authorized: Git initialized first, then Phase 1.

## Context

`/home/eric/GitHub/games/iReach` is empty and not a git repo. The goal is **Reach**, a polished, map-first product for understanding a location through travel time. It answers: where can I get to, what can I reach, and how convenient is daily life here? The owner wants it to be genuinely useful and technically strong: real networks, real schedules, and honesty about data limits. It should not look like a dashboard or a tutorial.

Decisions confirmed with the owner:
- **First city: New York City.** City-specific details live in a city config, so other cities can be added later.
- **Free and open data and services only.** No API keys and no paid services.
- **Driving is included, labeled as an estimate.** Free sources have no live or historical traffic data, so driving times are clearly marked.
- **Local-first saving plus share links.** No accounts or backend in the first release; cloud sync comes later.

Environment: Node 24, npm 11, Java 21, Python 3.12, 12 cores, about 7 GB RAM (WSL). No Docker, Rust or GDAL. The owner's sibling project uses React 19, Vite 8, TypeScript 6, Vitest, Playwright, ESLint, Dexie and lucide-react, so Reach uses the same stack.

## 1. Core idea: the travel-time field

The engine does not draw circles or call outside isochrone APIs. For a chosen origin, mode and departure, it computes **arrival time at every street vertex**, using the real street graph and transit timetables. Every feature is built from that one result:

- **Map:** the field is rasterized to a grid of roughly 30 m cells and drawn by a custom WebGL layer in MapLibre. The time cutoff is a shader uniform, so dragging between 0 and 60 minutes runs at 60 fps without recomputing. A newly computed area spreads out from the origin as an animated wavefront. When the mode changes, the old and new fields blend into each other pixel by pixel.
- **Contours:** marching squares produce crisp, labeled outlines at 15, 30, 45 and 60 minutes. They are also used for area statistics and GeoJSON export.
- **Places:** each point of interest is linked to the street network when the data is built, so travel times to thousands of places are lookups.
- **Hover:** a predecessor chain gives the route to any point on the map, for example "Walk 4 min → A train 14 min (6 stops) → walk 3 min".
- **Scores, comparisons, commute search and heatmaps** are all combinations of fields.

## 2. Architecture

The project is a monorepo using npm workspaces:

```
apps/web/            React 19 + TS + Vite 8 app (MapLibre GL JS 5, custom WebGL layer)
packages/engine/     Routing, fields, contours, scoring, insights, binary data formats.
                     No DOM dependencies; runs in Web Workers (Comlink) and Node worker_threads.
packages/pipeline/   Node/TS CLI: fetch → parse → build → validate → precompute → publish
cities/nyc/          city.config.ts: coverage polygon, feeds, POI category rules,
                     day profiles, timezone, mode parameters, attribution
docs/                implementation-plan.md, methodology.md, data-sources.md, validation.md
tools/validate-r5/   Optional Python (r5py/Conveyal R5) comparison harness
data/                (gitignored) raw download cache + built bundles
```

**Routing runs in the browser.** The engine works on compact binary city bundles inside a pool of Web Workers. This means:
- no routing server and no running cost;
- a location the user enters never leaves the device;
- a share link reproduces results exactly;
- the app can work offline as a PWA.

The same engine runs in Node to precompute the citywide heatmaps. If NYC exceeds the performance or memory budgets, the fallback is to port the hot loops to Rust/WASM. A routing server is a last resort, and I would ask before adding one.

### Engine (`packages/engine`)
- **Street graph:** a compact adjacency array (CSR) over simplified OSM ways, with per-mode access flags and costs. Origins are snapped onto the nearest edge, not just the nearest node.
  - **Walk:** 1.3 m/s by default, adjustable. Motorways are excluded. Steps carry a penalty, and step-free mode removes them.
  - **Bike:** Fast and Comfortable profiles. Comfortable approximates Level of Traffic Stress (LTS) from OSM `cycleway` and highway class, preferring protected lanes and greenways. One-way streets are respected.
  - **Car:**
    - Speeds come from road class and `maxspeed`, using NYC's 25 mph default.
    - Traffic signals and turn restrictions carry penalties.
    - Congestion multipliers vary by time of day and borough.
    - A parking allowance applies, larger in Manhattan below 60th St.
    - Results are always labeled "Estimate · no live traffic".
- **Transit:** RAPTOR (round-based transit routing) over GTFS schedules.
  - Footpath transfers are precomputed on the walk graph, and GTFS `transfers.txt` is used.
  - Service days come from calendar and calendar_dates. Times past 24:00 are handled. Times are measured from "noon minus 12h", as GTFS specifies, so DST days are correct.
  - Access is a walk from the origin, capped at 20 minutes and adjustable. Egress is a multi-source Dijkstra from the stops reached.
- **Exact vs typical:** "exact departure" gives the result for one departure time. "Typical" gives the median over several departures across a 20-minute window, which accounts for waiting. It is computed progressively: the exact result appears first, then is refined.
- **Reverse (arrive-by):** reverse Dijkstra on the reversed graph plus reverse RAPTOR. This gives fields of time *to* a destination, which the commute and home-finder features need.
- **Itinerary reconstruction:** predecessor labels for walk edges and transit legs, per RAPTOR round.
- **Rasterization:**
  - Edges are sampled into the grid.
  - A short distance transform covers the inside of blocks, limited to about 120 m of off-street walking.
  - A land mask stops the field from spreading across rivers.
- **Contours:** marching squares over the field grid (own implementation or d3-contour).
- **Performance budgets**, on a mid-range laptop and enforced by `npm run bench`:

  | Operation | Budget |
  | --- | --- |
  | Walk field | ≤ 150 ms |
  | Transit field, exact departure | ≤ 700 ms |
  | Transit field, typical | ≤ 3 s, progressive |
  | Raster + contours | ≤ 60 ms |
  | Hover itinerary | ≤ 16 ms |

### Data pipeline (`packages/pipeline`, `npm run data:build -- --city nyc`)
1. **Fetch** with caching, using Last-Modified/ETag and checksums. Every source, URL, date and license is recorded in a provenance manifest.
2. **Parse OSM** from the Geofabrik New York PBF (about 498 MB, checked Oct 21, 2026).
   - The streaming parser makes two passes: first ways, then only the nodes those ways use.
   - Data is clipped to the five-borough coverage polygon.
   - Walk, bike and car graphs are built. Degree-2 nodes are contracted. The largest connected component is kept per mode, and real links such as bridges, the tram and ferries are preserved.
3. **Merge GTFS feeds** with namespaced IDs. The validation gates are:
   - The feed's calendar must cover the chosen representative dates (a typical non-holiday Tue–Thu, plus a Saturday and a Sunday).
   - Stops must link to the street network.
   - Feeds that fail are excluded and listed in the methodology page. Example: the PATH feed's listed validity ended Jun 1, 2026, so it is checked and disclosed if still expired.
4. **Compile the timetable.** Trips are grouped by stop pattern. Trips that share a running-time profile are stored once. Data is chunked by day profile and loaded lazily. A size budget is enforced: transit per day profile ≤ 15 MB compressed, and the street graph ≤ 8 MB compressed.
5. **Points of interest:** categorized from OSM tags plus authoritative open datasets, with duplicates removed. Each is linked to the street network. Parks link through boundary points sampled every 50 m, so a large park counts as reached at its edge.
6. **Context layers:** neighborhoods (NTA 2020), census block population, LODES workplace jobs, and transit route shapes and stops for display.
7. **Search index:** neighborhoods, stations, places and street intersections.
8. **Publish** versioned bundles with content-hashed filenames, plus `manifest.json` (data version, feed validity, sources, licenses).

### Data sources (all free; none need a key)

| Purpose | Source |
| --- | --- |
| Streets, places, park entrances | OpenStreetMap via Geofabrik (`new-york-latest.osm.pbf`) |
| Subway (incl. SIR) | MTA `rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip` (checked Oct 2026) |
| Buses | MTA `gtfs_bx`, `gtfs_b`, `gtfs_m`, `gtfs_q`, `gtfs_si`, `gtfs_busco` (about 55 MB zipped in total) |
| Commuter rail | MTA `gtfslirr.zip`, `gtfsmnr.zip`. Boarding and alighting only at stops inside coverage; pass-through trips allowed. |
| Ferry, tram, PATH | NYC Ferry, Staten Island Ferry, Roosevelt Island Tram, PATH, located through the Mobility Database. Each is included only if current. |
| Groceries | NYS Retail Food Stores (data.ny.gov). Store square footage separates supermarkets from bodegas. Supplemented by OSM `shop=*`. |
| Health | NYS DOH health facilities (hospitals, ERs, clinics) plus OSM pharmacies and doctors |
| Education, parks, childcare | NYC DOE school locations, NYC Parks properties, NYC DOHMH childcare (NYC Open Data) |
| Neighborhoods, boundaries | NYC NTA 2020 and borough boundaries |
| Population, jobs | Census 2020 blocks, LEHD LODES8 WAC (NY) |
| Step-free stations (Phase 3) | MTA Subway Stations ADA status (data.ny.gov) |
| Bikeshare (Phase 3) | Citi Bike GBFS |
| Driving calibration (Phase 3) | NYC TLC trip records, NYC DOT traffic speeds |
| Basemap | OpenFreeMap vector tiles (OpenMapTiles schema) with a custom Reach style. Fonts come from OpenFreeMap. Self-hosted Protomaps PMTiles is a drop-in alternative. |
| Address search | NYC Planning GeoSearch v2 (`geosearch.planninglabs.nyc/v2/autocomplete`), plus a local index (MiniSearch) and Photon for places outside NYC. Requests are debounced and throttled. |

Licensing and attribution:
- "© OpenStreetMap contributors" appears on the map and on every export.
- The derived OSM point-of-interest database is distributed under ODbL.
- MTA data is free to use, but **no MTA logos, official route "bullets" or official map design** may be used. Route chips use neutral shapes with the GTFS route colors.
- NYC and NYS Open Data terms apply. Census and LODES data are public domain.

## 3. Product and experience

**Navigation:** Explore · Compare · Plan (commute and home finder) · City · Saved · Methodology.
- **Desktop:** a full-bleed map, a floating left panel and a bottom time scrubber.
- **Mobile:** a bottom sheet with three snap points, thumb-reach controls and gesture-safe map interaction.
- **Visual design:**
  - Near-monochrome basemaps: warm paper for the light theme, deep ink for the dark theme, following the system setting.
  - One vivid, perceptually uniform travel-time color ramp that is safe for color blindness.
  - Restrained, glassy panels and tabular numerals. Fonts are self-hosted with Fontsource.
  - Motion only where it carries meaning; reduced-motion preferences are respected.
- **Accessibility of the app itself:** WCAG AA contrast and keyboard access, including a ⌘K command palette. Every map result also has an equivalent text summary or table for screen readers.

**Honesty, built in:**
- Every result has a data badge, e.g. "Schedules as of Oct 16 · OSM Oct 21 · not real-time".
- Areas outside the five boroughs are masked as "outside coverage".
- Searching outside coverage shows the location and explains plainly that it isn't covered, without fabricating results.
- Driving is always marked as an estimate.
- Missing data is never presented as "zero access".
- **Methodology** page: sources, versions, assumptions (walking speed, transfer rules, decay functions), validation results and known gaps (for example NJ Transit, real-time disruptions, OSM completeness).

**Features beyond the brief, which I recommend:**
- Hover anywhere to see the route there.
- "Open when you arrive", from OSM `opening_hours` and the chosen departure time.
- Typical vs best-case transit times.
- Difference maps in comparisons ("where A beats B").
- Day-in-the-life playback: scrub through 24 hours to watch reach grow and shrink.
- Step-free (wheelchair or stroller) routing: the other meaning of "accessibility", and a real need in NYC.
- Jobs reachable (LODES).
- Catchment: how many residents can reach this spot.
- A fair meeting-spot finder for groups.
- Offline-capable PWA.

## 4. Phases

Each phase ends with a usable product and focused commits. I will check in with you after Phase 1, because judging realism needs your local knowledge of NYC.

### Phase 1 — Real reach (features 1, 2, 3, basic sharing)
- **Setup:** `git init`, `.gitignore` (`data/`, `node_modules`, build outputs), and this plan saved as `docs/implementation-plan.md`. Monorepo scaffold with TS, ESLint, Prettier, Vitest and Playwright. `npm run check` runs typecheck, lint, tests and build.
- **Pipeline:** OSM graphs, all MTA GTFS feeds, points of interest (OSM plus groceries, health, schools and parks datasets), coverage polygon, search index, provenance manifest, size budgets. Also a small committed **fixture bundle** (a slice of lower Manhattan) for fast tests and e2e.
- **Engine:** walk, bike and car Dijkstra; RAPTOR with calendars; exact and typical departures; rasterization, contours and itineraries; worker pool with cancellation of stale requests (scrubbing produces many). Benchmarks against the budgets.
- **Web:**
  - Custom basemap style, the WebGL field layer and labeled contours.
  - Search, click-to-set origin and "use my location" (with a coverage check).
  - Origin labeled by the nearest intersection, e.g. "5th Ave & W 23rd St", computed locally.
  - Mode switch, cutoffs (15/30/60 or custom), day profile (weekday/Sat/Sun), departure time slider, and presets for rush hour, midday, evening and late night.
  - Progressive reveal: the walk field appears while the transit timetable streams in.
  - Hover itinerary, and transit lines and stations drawn from GTFS.
  - **Places panel:** category filters, travel times, route summary, details (address, hours, source) and counts of essential services.
  - Share URLs carrying the full view state and the pinned data version, with a notice when the data has changed since.
  - Data badges, coverage mask and Methodology page. Responsive desktop and mobile layouts; light and dark themes.

### Phase 2 — Understand and compare (features 4, 5, 6, 8)
- **Scoring** (pure functions in `engine/scoring`), per category, mode and time profile:
  - Essentials (groceries, pharmacy, health): time to the nearest destination and to the 3rd-nearest (a measure of choice).
  - Variety categories (food, shopping, entertainment): decay-weighted counts with diminishing returns.
  - Transit: frequency-weighted departures within 10 minutes' walk, distinct routes, and jobs within 45 minutes.
  - Scores are normalized as **population-weighted percentiles across NYC**, and always shown next to the raw facts.
  - Weights are customizable, with presets for car-free professional, family with kids, student, retiree and custom.
- **Insights:** a deterministic rule engine. Every sentence states the numbers it is based on, e.g. "Night service drops reachable area by 58% after 11 pm" or "Only one subway line within a 10-min walk". There is no AI-generated text in v1.
- **Compare (2–4 locations):** overlay mode or side-by-side synced maps (swipeable on mobile), difference map, statistics table, category radar, commute times to saved destinations, pros and cons. Time comparison covers the same place at two times, e.g. weekday 8 am vs Sunday 1 am.
- **Plan:**
  - Destinations for one or more people, each with a mode, a maximum time and an arrival time. These become arrive-by fields that combine into a feasibility map.
  - Neighborhoods are ranked by commute fit plus personal amenity weights, with the reasons shown.
  - Fairness options cover the group case: minimize the worst commute, or balance commutes.
- **Saved (Dexie):** places such as Home and Work, comparisons, scenarios and preferences.
- **Exports:** PNG summary card from the map canvas plus a stats overlay with attribution, GeoJSON contours, a printable location report, and Web Share on mobile.

### Phase 3 — The whole city and production readiness (feature 7, plus hardening)
- **Precompute** on an H3 resolution-9 grid (about 8k land cells):
  - Each cell gets category metrics, jobs and population reachable, and reachable area.
  - Profiles: walk; bike; transit (weekday AM, midday, evening, late night, Saturday, Sunday); car (peak, off-peak).
  - Runs in Node `worker_threads` with a SharedArrayBuffer graph, and is resumable.
  - Shipped data per cell is small, so custom weights re-rank the whole city instantly in the browser.
- **City view:** accessibility heatmaps (2D, plus an optional 3D hex "skyline"), transit coverage, change maps (night and weekend vs weekday), neighborhood rankings, and neighborhood profile pages (`/n/:nta`).
- **More modes:** step-free routing using MTA ADA stations and OSM steps, and Citi Bike mode (walk to dock, ride, walk from dock).
- **Driving calibration:** congestion factors derived from TLC trip records and DOT speeds, documented.
- **Production:**
  - PWA caching of data bundles.
  - Performance hardening, with a Rust/WASM port only if the budgets are missed.
  - Static deployment; I will ask you which host.
  - A scheduled data refresh with validation gates, which refuses to publish if a feed has expired.
  - City config audit, so a second city is configuration plus data.
- **Later, outside this plan:** Supabase accounts and sync, short links and link-preview images, NJ Transit coverage (needs a free developer registration), real-time service alerts, a second city.

## 5. Verification

- **`npm run check`** on every commit: typecheck, ESLint, Vitest and production build.
- **Engine correctness:**
  - Dijkstra and RAPTOR on synthetic networks.
  - Property-based tests (fast-check) comparing RAPTOR with a brute-force search on random small timetables.
  - Calendar exceptions, trips after midnight, DST service days, reverse search matching forward search, and contour and raster invariants.
- **Pipeline:** tiny OSM and GTFS fixtures, plus manifest and budget gates.
- **Realism:**
  - A `docs/validation.md` spot-check suite of known NYC trips across modes, times and boroughs, with references.
  - An optional r5py (Conveyal R5) comparison on about 1,000 random origin–destination pairs. It reports median and 90th-percentile differences per mode. R5 may need more RAM than WSL's 7 GB for all of NYC, in which case it runs on a Manhattan + Brooklyn subset.
- **UI:** Playwright with `PW_HEADLESS=true` (SwiftShader WebGL) at 1440×900, 834×1112 and 390×844.
  - Flows: search → field renders → mode/time change → places → share link reproduces the state; compare; plan.
  - Screenshots are reviewed for visual quality.
- **Dev server:** ports start at 5174 (Vite's default + 1). Every server I start is stopped, and its port confirmed free, before a task ends.

## 6. Main risks and mitigations

| Risk | Mitigation |
| --- | --- |
| NYC transit data is too heavy for phones | Trip-profile dedup, per-day lazy chunks and time-window chunking; Rust/WASM port; a routing server only with your approval |
| Feed quality (expired PATH, ferry gaps, OSM sidewalk duplication) | Validation gates and disclosure; walk-profile rules for separately mapped sidewalks |
| Free public services (OpenFreeMap, GeoSearch, Photon) are best-effort | Provider abstraction, local search fallback, self-hosted PMTiles option |
| 7 GB RAM for builds and validation | Streaming two-pass OSM parse, typed arrays, subset validation |
| Scope | Phased delivery; each phase ships a coherent, tested product |
