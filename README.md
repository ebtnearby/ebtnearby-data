# ebtnearby-data

Slow-changing context data for [EBTNearby](https://github.com/ebtnearby/ebtnearby), rolled up to counties.
Large downloads run here, not in the site's weekly build. Each output is one small file, published as a release asset.

## food-access.json

From the USDA Economic Research Service **Food Access Research Atlas**
(https://www.ers.usda.gov/data-products/food-access-research-atlas/download-the-data), census tract level,
rolled up to counties and states. Two maps:

| Key | Map | Stores counted | Population |
| --- | --- | --- | --- |
| `lram` | Large Retailer Access Map, 2019 (the atlas before 2026) | supermarkets, supercenters, large grocery stores | 2010 Census |
| `sram` | SNAP-authorized Retailer Access Map, 2025 | every store that takes SNAP, except farmers markets and delivery routes | 2020 Census, LandScan 2020 |

**Measure:** percent of residents who live more than 1 mile (urban tract) or 10 miles (rural tract), in a straight
line, from the nearest store of that kind: the sum of the tract counts (`lapop1` for urban tracts, `lapop10` for
rural, `SD_SRAM_` in SRAM) over the sum of tract populations. ERS leaves the count blank in tracts that are not
flagged low-access at that distance (under 500 people and under 33% beyond it), and blank counts as 0, as in
ERS's own totals: the 2019 national figure equals the sum of ERS's `LAPOP1_10` (68.6 million people, 22.2%).

**Download:** `https://github.com/ebtnearby/ebtnearby-data/releases/latest/download/food-access.json` (about 440 KB).

```json
{
  "generated": "2026-12-22",
  "measure": "...",
  "sources": { "lram": { "year": 2019, "stores": "...", "url": "...", "sha256": "..." }, "sram": { "year": 2025 } },
  "national": { "lram": 22.2, "sram": 8.6 },
  "states":   { "georgia": { "name": "Georgia", "lram": 30.9, "lramPop": 9687653, "sram": 12.8, "sramPop": 10711908 } },
  "counties": { "fulton county|georgia": { "name": "Fulton County", "state": "Georgia", "fips": "13121",
                "lram": 29.5, "lramPop": 920581, "sram": 14.3, "sramPop": 1066710 } }
}
```

County keys are `normPlace(county)|normPlace(state)` (lower case, accents and punctuation removed), the same
key EBTNearby uses. 2019 counties use 2010 names; 2025 counties appear under both their 2020 and 2024 names
(they differ only in Connecticut, where 8 counties became 9 planning regions in 2022). `fips` is given when the
name follows the tract's county code. A county missing from one map has no value for it.

## Run

    node scripts/food-access.mjs             # download (about 28 MB) and build out/food-access.json
    node scripts/food-access.mjs --offline   # rebuild from the zips in .cache/
    node scripts/test.mjs

Node 22+, built-ins only (no npm packages). The build fails and writes nothing if a check fails (3,000+ counties
and 51 states per map, shares in 0..100, national population and share in a sane range).

## Publish

`.github/workflows/food-access.yml` runs by hand and on January 15 and July 15. It publishes a release
`food-access-YYYYMMDD-<run>` marked **Latest** only when ERS's zips changed (`-f force=true` to publish anyway),
and keeps the newest 6. Every release must carry **all** published files: readers use `releases/latest/download/`.

    gh workflow run food-access.yml -R ebtnearby/ebtnearby-data
