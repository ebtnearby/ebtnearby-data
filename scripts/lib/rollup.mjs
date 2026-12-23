// Tract rows -> county and state shares of people who live far from a store.
// Measure (both maps): people more than 1 mile (urban tract) or 10 miles (rural tract), straight-line, from the
// nearest store, divided by the tract population; summed over the county's tracts. ERS leaves the count blank in
// tracts that are not flagged low-access at that distance (under 500 people and under 33% beyond it); blank
// counts as 0, as ERS's own totals do.
// Counts (`counts` on each tract) are summed as they are: households with no vehicle, SNAP households, census
// tracts and tracts flagged low income and low access (LILA). In SRAM these columns are filled for every tract
// (14 of 84,119 blank), so the county sum is the full count; blank counts as 0.

// Must match normPlace in the ebtnearby repo (scripts/lib/census.mjs): it is the join key.
export const normPlace = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
export const countyKey = (county, state) => `${normPlace(county)}|${normPlace(state)}`;

const num = (v) => {
  if (v == null || v === '' || v === 'NULL') return 0;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const tractId = (v) => String(v).trim().padStart(11, '0');

/**
 * tracts: [{ tract, state, county, urban (bool), pop, far1, far10, counts?: { name: number } }]
 * Returns { counties: Map(key -> { name, state, fips, pop, far, counts }), states: Map(normState -> { name, pop, far, counts }) }.
 * withFips: false when the county names do not follow the tract's own county code (2024 names on 2020 tracts).
 */
export function rollup(tracts, { withFips = true } = {}) {
  const counties = new Map(), states = new Map();
  for (const t of tracts) {
    if (!t.state || !t.county || !(t.pop > 0)) continue;
    const far = Math.min(t.pop, t.urban ? t.far1 : t.far10);
    const add = (o) => { for (const [n, v] of Object.entries(t.counts ?? {})) o.counts[n] = (o.counts[n] ?? 0) + v; };
    const k = countyKey(t.county, t.state);
    let c = counties.get(k);
    if (!c) counties.set(k, (c = { name: t.county, state: t.state, fips: withFips ? tractId(t.tract).slice(0, 5) : null, pop: 0, far: 0, counts: {} }));
    c.pop += t.pop; c.far += far; add(c);
    const sk = normPlace(t.state);
    let s = states.get(sk);
    if (!s) states.set(sk, (s = { name: t.state, pop: 0, far: 0, counts: {} }));
    s.pop += t.pop; s.far += far; add(s);
  }
  return { counties, states };
}

const flag = (v) => (String(v ?? '').trim() === '1' ? 1 : 0);

/** LRAM 2019 (one CSV, 2010 tracts and county names). LILATracts_1And10: low income and low access, 1 and 10 miles. */
export function lramTracts(rows) {
  return rows.map((r) => {
    const pop = num(r.Pop2010 ?? r.POP2010), lila = flag(r.LILATracts_1And10);
    return {
      tract: r.CensusTract, state: r.State, county: r.County, urban: r.Urban === '1',
      pop, far1: num(r.lapop1), far10: num(r.lapop10),
      counts: { tracts: 1, lila, lilaPop: lila ? pop : 0 },
    };
  });
}

/** SRAM 2025 (straight-line file joined to the general file for Urban and POP2020). county: 'County20' | 'County24'. */
export function sramTracts(distRows, generalRows, county = 'County24') {
  const gen = new Map(generalRows.map((r) => [tractId(r.CensusTract20), r]));
  const out = [];
  for (const r of distRows) {
    const g = gen.get(tractId(r.CensusTract20));
    if (!g) continue;
    const pop = num(g.POP2020), urban = g.Urban === '1', lila = flag(r.SD_SRAM_LILATracts_1And10);
    out.push({
      tract: r.CensusTract20, state: r.State, county: r[county], urban,
      pop, far1: num(r.SD_SRAM_lapop1), far10: num(r.SD_SRAM_lapop10),
      counts: {
        tracts: 1, lila, lilaPop: lila ? pop : 0,
        hh: num(g.OHU2020), hunv: num(g.TractHUNV), snap: num(g.TractSNAP),
        // Households with no vehicle more than 1/2 mile from a SNAP store (ERS's vehicle measure, urban and rural).
        hunvHalf: num(r.SD_SRAM_lahunvhalf),
        // SNAP households far from a SNAP store: 1 mile in an urban tract, 10 miles in a rural one (as lapop).
        snapFar: num(urban ? r.SD_SRAM_lasnap1 : r.SD_SRAM_lasnap10),
      },
    });
  }
  return out;
}

export const pct = (far, pop) => (pop > 0 ? Math.round((1000 * far) / pop) / 10 : null);

const cap = (n) => n[0].toUpperCase() + n.slice(1);
/** counts { lila: 3 } of map 'sram' -> o.sramLila = 3 (whole numbers). */
const putCounts = (o, m, counts = {}) => { for (const [n, v] of Object.entries(counts)) o[`${m}${cap(n)}`] = Math.round(v); };

/** National totals of every count: { lramTracts, sramHunvHalf, ... } summed over the states of each map. */
export function nationalCounts(states) {
  const out = {};
  for (const s of Object.values(states)) {
    for (const [k, v] of Object.entries(s)) if (/^(lram|sram)[A-Z]/.test(k) && k !== 'lramPop' && k !== 'sramPop') out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

/** Merge per-measure rollups into the published shape. measures: { lram: rollup, sram: [rollup, rollup] }. */
export function merge(measures) {
  const counties = {}, states = {};
  for (const [m, parts] of Object.entries(measures)) {
    for (const part of [].concat(parts)) {
      for (const [k, c] of part.counties) {
        const o = (counties[k] ??= { name: c.name, state: c.state });
        if (c.fips && !o.fips) o.fips = c.fips;
        if (o[m] == null) { o[m] = pct(c.far, c.pop); o[`${m}Pop`] = c.pop; putCounts(o, m, c.counts); }
      }
      for (const [k, s] of part.states) {
        const o = (states[k] ??= { name: s.name });
        if (o[m] == null) { o[m] = pct(s.far, s.pop); o[`${m}Pop`] = s.pop; putCounts(o, m, s.counts); }
      }
    }
  }
  const sort = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return { counties: sort(counties), states: sort(states) };
}
