# Reach

Reach shows how far you can get from any address in New York City by walking, cycling,
transit or car. It also shows what you can reach within that time: groceries, parks,
clinics, schools and more. Travel times come from real streets and published transit
schedules, and they are computed on your device.

- **Map first.** A GPU-drawn travel-time field you can scrub from 5 to 90 minutes without
  recomputing. Hover any point to see how you'd get there.
- **Real networks.** Walking, cycling and driving run on OpenStreetMap streets, with one-way
  streets, stairs and bike infrastructure taken into account. Transit uses RAPTOR over the
  MTA, ferry and commuter-rail schedules, including waits and transfers.
- **Honest data.** Every result names its schedule date and sources. Feeds with expired
  schedules are excluded and disclosed. Driving is labeled as an estimate.

See [docs/implementation-plan.md](docs/implementation-plan.md) for the product plan and phases,
and [docs/validation.md](docs/validation.md) for realism checks and performance.

## Getting started

Requires Node 24+ and about 6 GB of free RAM for the data build.

```bash
npm install
npm run data:build      # downloads NYC open data (~600 MB) and builds bundles (~2 min)
npm run dev             # serves the app on the first free port from 5174
```

`npm run data:build -- --offline` rebuilds from cached downloads. Add `--keep-work` to also
write uncompressed bundles to `data/work/` for analysis.

## Commands

| Command | What it does |
| --- | --- |
| `npm run check` | Type check, lint, unit/property tests, production build |
| `npm run test:e2e` | Playwright flows on desktop and mobile (needs a data build) |
| `npm run bench` | Engine timings across ten origins vs. the performance budgets |
| `node packages/pipeline/src/validate.ts` | Realism spot checks; rewrites `docs/validation.md` |

## How it fits together

```
cities/nyc/city.config.ts   Sources, coverage, feeds and place datasets for New York City
packages/pipeline           OSM PBF + GTFS + open data → compact binary bundles + manifest
packages/engine             Street search, RAPTOR, rasterization, contours, journeys (no DOM)
apps/web                    React + MapLibre app; the engine runs in a Web Worker
```

The pipeline writes content-hashed, gzip-compressed bundles plus a `manifest.json` to
`apps/web/public/data/nyc/`. The manifest records every source, feed validity date,
representative service date and file size. Generated data is not committed: OSM-derived data
is © OpenStreetMap contributors under the ODbL, and MTA data is used under the MTA's data feed
terms. Reach does not use MTA logos or trade dress.

## Data sources

OpenStreetMap (Geofabrik), MTA GTFS (subway, buses, LIRR, Metro-North), NYC Ferry, Staten
Island Ferry, PATH (currently excluded because its schedule has expired), NYS Retail Food
Stores, NYC Facilities Database, NYC Parks Properties, NYC borough and neighborhood
boundaries. Map tiles come from OpenFreeMap. Address search uses NYC Planning GeoSearch, with
Photon as a fallback. The in-app methodology page lists versions and licenses for each build.
