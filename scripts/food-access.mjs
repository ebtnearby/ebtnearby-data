// Builds out/food-access.json from the USDA ERS Food Access Research Atlas (both maps, tract level -> county).
//   node scripts/food-access.mjs            download (two zips, about 28 MB) and build
//   node scripts/food-access.mjs --offline  reuse the zips in .cache/
// Built-ins only (Node 22+). Fails, and writes nothing, when a check below does not pass.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzip } from './lib/unzip.mjs';
import { parseCsv } from './lib/csv.mjs';
import { rollup, lramTracts, sramTracts, merge, nationalCounts } from './lib/rollup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'out');
const OFFLINE = process.argv.includes('--offline');
const UA = 'EBTNearby-data/1.0 (+https://ebtnearby.com)';
const PAGE = 'https://www.ers.usda.gov/data-products/food-access-research-atlas/download-the-data';
const BASE = 'https://www.ers.usda.gov';

// Each map: how to find its zip on the download page, and the link seen on 2026-12-22 if the page changes.
const MAPS = {
  sram: {
    match: /href="([^"]*snap-authorized-retailer-access-map[^"]*\.zip[^"]*)"/i,
    fallback: '/media/29395/2025-snap-authorized-retailer-access-map-sram-data.zip',
    name: 'Food Access Research Atlas, SNAP-authorized Retailer Access Map (SRAM)',
    stores: 'stores that take SNAP (all types except farmers markets and delivery routes)',
    population: '2020 Census, LandScan USA 2020',
    file: 'sram.zip',
  },
  lram: {
    match: /href="([^"]*large-retailer-access-map[^"]*data\.zip[^"]*)"/i,
    fallback: '/media/5627/2019-large-retailer-access-map-lram-formerly-known-as-the-food-access-research-atlas-fara-data.zip',
    name: 'Food Access Research Atlas, Large Retailer Access Map (LRAM)',
    stores: 'supermarkets, supercenters and large grocery stores',
    population: '2010 Census',
    file: 'lram.zip',
  },
};

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      log(`  retry ${i} after ${e.message}`);
      await sleep(2000 * 2 ** i);
    }
  }
}

async function download() {
  fs.mkdirSync(CACHE, { recursive: true });
  let page = '';
  if (!OFFLINE) {
    try { page = (await get(PAGE)).toString('utf8'); } catch (e) { log(`download page: ${e.message}; using known links`); }
  }
  const got = {};
  for (const [id, m] of Object.entries(MAPS)) {
    const f = path.join(CACHE, m.file);
    const href = (page.match(m.match)?.[1] ?? m.fallback).replace(/&amp;/g, '&');
    const url = new URL(href, BASE).href;
    if (!OFFLINE) {
      log(`${id}: ${url}`);
      fs.writeFileSync(f, await get(url));
      await sleep(1000);
    } else if (!fs.existsSync(f)) throw new Error(`--offline: ${f} is missing`);
    const buf = fs.readFileSync(f);
    got[id] = { buf, url: url.split('?')[0], bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  }
  return got;
}

const entry = (files, re, what) => {
  const name = [...files.keys()].find((n) => re.test(n));
  if (!name) throw new Error(`${what}: no file matching ${re} in the zip (has: ${[...files.keys()].join(', ')})`);
  return parseCsv(files.get(name).toString('utf8'));
};
// The year is in the zip's file name on the download page ("2025-snap-...", "2019-large-...").
const yearOf = (url, fallback) => Number(url.match(/\/(20\d\d)-/)?.[1] ?? fallback);

function check(out) {
  const problems = [];
  const counties = Object.values(out.counties);
  for (const m of ['lram', 'sram']) {
    const have = counties.filter((c) => c[m] != null);
    if (have.length < 3000) problems.push(`${m}: only ${have.length} counties`);
    const states = Object.values(out.states).filter((s) => s[m] != null).length;
    if (states < 51) problems.push(`${m}: only ${states} states`);
    const bad = have.filter((c) => !(c[m] >= 0 && c[m] <= 100));
    if (bad.length) problems.push(`${m}: ${bad.length} shares outside 0..100`);
    const pop = have.reduce((a, c) => a + c[`${m}Pop`], 0);
    if (pop < 300e6 || pop > 360e6) problems.push(`${m}: population ${pop} looks wrong`);
    const nat = out.national[m];
    if (!(nat > 1 && nat < 50)) problems.push(`${m}: national share ${nat}% looks wrong`);
  }
  // Counts: a part never exceeds its whole, and the national totals sit near ERS's own (2,483,853 households with
  // no vehicle beyond 1/2 mile of a SNAP store, 2025; 9,000+ LILA tracts in 2019).
  for (const c of counties) {
    const n = `${c.name}, ${c.state}`;
    if (c.sramHunvHalf > c.sramHunv) problems.push(`${n}: no-vehicle households far (${c.sramHunvHalf}) over all no-vehicle (${c.sramHunv})`);
    if (c.sramSnapFar > c.sramSnap) problems.push(`${n}: SNAP households far (${c.sramSnapFar}) over all SNAP (${c.sramSnap})`);
    for (const m of ['lram', 'sram']) if (c[`${m}Lila`] > c[`${m}Tracts`]) problems.push(`${n}: ${m} LILA tracts over tracts`);
  }
  const n = out.national;
  if (!(n.sramHunvHalf > 1e6 && n.sramHunvHalf < 5e6)) problems.push(`sram: ${n.sramHunvHalf} no-vehicle households far looks wrong`);
  if (!(n.sramSnapFar > 5e5 && n.sramSnapFar < 1e7)) problems.push(`sram: ${n.sramSnapFar} SNAP households far looks wrong`);
  for (const m of ['lram', 'sram']) if (!(n[`${m}Lila`] > 1000 && n[`${m}Lila`] < n[`${m}Tracts`] / 2)) problems.push(`${m}: ${n[`${m}Lila`]} LILA tracts looks wrong`);
  if (problems.length) throw new Error(`checks failed:\n  ${problems.join('\n  ')}`);
}

const zips = await download();
const sramFiles = unzip(zips.sram.buf), lramFiles = unzip(zips.lram.buf);
const sramDist = entry(sramFiles, /straight line distance data\.csv$/i, 'sram');
const sramGen = entry(sramFiles, /general tract characteristics data\.csv$/i, 'sram');
const lramRows = entry(lramFiles, /food access research atlas\.csv$/i, 'lram');
log(`tracts: sram ${sramDist.length}, lram ${lramRows.length}`);

const lram = rollup(lramTracts(lramRows));
// SRAM gives each 2020 tract both its 2020 county and its 2024 county. They differ only in Connecticut (8
// counties -> 9 planning regions in 2022); publishing both lets the site match whichever names the USDA feed uses.
const sram24 = rollup(sramTracts(sramDist, sramGen, 'County24'), { withFips: false });
const sram20 = rollup(sramTracts(sramDist, sramGen, 'County20'));
const { counties, states } = merge({ lram, sram: [sram20, sram24] });
const nat = (r) => { let p = 0, f = 0; for (const s of r.states.values()) { p += s.pop; f += s.far; } return Math.round((1000 * f) / p) / 10; };

const today = new Date().toISOString().slice(0, 10);
const out = {
  generated: today,
  measure: 'Percent of residents who live more than 1 mile (urban census tract) or 10 miles (rural census tract), in a straight line, from the nearest store of the kind below. Summed over the census tracts of each county or state.',
  sources: Object.fromEntries(Object.entries(MAPS).map(([id, m]) => [id, {
    name: m.name, publisher: 'USDA Economic Research Service', year: yearOf(zips[id].url, id === 'sram' ? 2025 : 2019),
    stores: m.stores, population: m.population, url: zips[id].url, page: PAGE, sha256: zips[id].sha256, bytes: zips[id].bytes,
  }])),
  counts: {
    Tracts: 'census tracts with people',
    Lila: 'census tracts flagged low income and low access at 1 mile (urban) or 10 miles (rural): LILATracts_1And10 (LRAM), SD_SRAM_LILATracts_1And10 (SRAM)',
    LilaPop: 'people living in those tracts (Pop2010 / POP2020)',
    Hh: 'occupied housing units, 2020 Census (OHU2020; SRAM only)',
    Hunv: 'housing units without a vehicle (TractHUNV; SRAM only)',
    HunvHalf: 'housing units without a vehicle more than 1/2 mile from a SNAP store, straight line, urban and rural tracts (SD_SRAM_lahunvhalf; SRAM only)',
    Snap: 'housing units receiving SNAP benefits (TractSNAP; SRAM only)',
    SnapFar: 'housing units receiving SNAP more than 1 mile (urban tract, SD_SRAM_lasnap1) or 10 miles (rural tract, SD_SRAM_lasnap10) from a SNAP store (SRAM only)',
  },
  national: { lram: nat(lram), sram: nat(sram20), ...nationalCounts(states) },
  states,
  counties,
};
check(out);

fs.mkdirSync(OUT, { recursive: true });
const json = JSON.stringify(out);
fs.writeFileSync(path.join(OUT, 'food-access.json'), json);
log(`out/food-access.json: ${Object.keys(counties).length} counties, ${Object.keys(states).length} states, ${(json.length / 1024).toFixed(0)} KB`);
log(`national counts: ${JSON.stringify(nationalCounts(states))}`);
log(`national: ${out.national.lram}% far from a supermarket (${out.sources.lram.year}), ${out.national.sram}% far from any SNAP store (${out.sources.sram.year})`);
