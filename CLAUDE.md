# ebtnearby-data

Context data for EBTNearby (site repo `ebtnearby/ebtnearby`, see its CLAUDE.md for the site rules). This repo
downloads large, slow-changing public datasets, rolls them up to counties, and publishes one small JSON file per
dataset as a GitHub Release asset. The site's weekly build downloads it with one request; a missing file only
leaves a line out there. README.md has the file format and the method.

## Rules
- Node 22+, `.mjs`, built-ins only (`fetch`, `fs`, `zlib`, `crypto`). No npm packages, no Python (owner).
- Never commit downloads or outputs (`.cache/`, `out/`). Outputs go out only as release assets.
- Public data only, no keys. Never add personal data. Anything new to publish (a new dataset) is an owner decision.
- County keys must stay `normPlace(county)|normPlace(state)` with `normPlace` identical to the site's
  (`scripts/lib/census.mjs` there; copy in `scripts/lib/rollup.mjs` here, tested).
- Every release carries every published file (readers use `releases/latest/download/<file>`). When a second
  dataset is added, its build must run in the same workflow and upload into the same release.
- A check failing (too few counties, shares out of range) publishes nothing: the last release stays live.
- Be polite to source servers: one download at a time, 1 s apart, backoff on errors.

## Files
| Path | What |
| --- | --- |
| `scripts/food-access.mjs` | Downloads the ERS Food Access Research Atlas (SRAM 2025 + LRAM 2019 zips), builds `out/food-access.json` |
| `scripts/lib/unzip.mjs`, `csv.mjs` | Minimal zip reader and CSV parser |
| `scripts/lib/rollup.mjs` | Tracts -> counties/states (shares and summed counts), `normPlace`, merge of both maps, `nationalCounts` |
| `scripts/tests/*.test.mjs`, `scripts/test.mjs` | Unit tests (no network) |
| `.github/workflows/food-access.yml` | Twice a year + by hand; publishes only when ERS's zips changed |

## Facts learned (2026-12-22)
- ERS renamed the 2019 atlas the "Large Retailer Access Map" (LRAM) and added the 2025 "SNAP-authorized Retailer
  Access Map" (SRAM, July 2026). Links are found on the download page by name; known links are the fallback.
- LRAM: one CSV, 72,531 tracts (2010), `NULL` for blank. Tract ids lost their leading zero (pad to 11).
- SRAM: straight-line, driving and general CSVs, 84,119 tracts (2020); Urban and POP2020 are in the general file.
  `County24` differs from `County20` only in Connecticut.
- The site shows the LRAM (supermarket) share; SRAM counts convenience and dollar stores as access.
- Counts (2026-12-22, fields in README): SRAM has housing units without a vehicle (`SD_SRAM_lahunvhalf`, `lahunv1`,
  `lahunv10`, `lahunv20`) and receiving SNAP (`SD_SRAM_lasnaphalf`, `lasnap1`, `lasnap10`, `lasnap20`) filled for every
  tract, so they are summed as they are. The site shows the no-car count at 1/2 mile and the SNAP count at 1 mile
  (urban) / 10 miles (rural), plus `LILATracts_1And10` tract counts from both maps. Totals and denominators come from
  the SRAM general file (`OHU2020`, `TractHUNV`, `TractSNAP`). Checks: a part never over its whole, national totals in
  range. The workflow publishes only when the zips change: run it with `force=true` after an output format change.
- Licence: ERS data is public domain (CC0). Refresh: ERS updates the atlas every few years; the workflow checks
  January 15 and July 15.
- 2019 match against the site: 3,118 of 3,135 counties. Not covered: Connecticut planning regions (the USDA store
  feed uses them; LRAM has the old counties), old Alaska areas, Bedford City VA, Guam, Virgin Islands.
