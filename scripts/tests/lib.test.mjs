import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { parseCsv } from '../lib/csv.mjs';
import { unzip } from '../lib/unzip.mjs';
import { countyKey, lramTracts, merge, normPlace, rollup, sramTracts } from '../lib/rollup.mjs';

/** One-entry deflate zip, written by hand so the reader is tested without a zip tool. */
function zipOf(name, text) {
  const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(0, 42);
  const cdOff = local.length + n.length + data.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length + n.length, 12); end.writeUInt32LE(cdOff, 16);
  return Buffer.concat([local, n, data, cd, n, end]);
}

test('unzip reads a deflated entry', () => {
  const files = unzip(zipOf('a/Data.csv', 'x,y\n1,2\n'));
  assert.deepEqual([...files.keys()], ['a/Data.csv']);
  assert.equal(files.get('a/Data.csv').toString(), 'x,y\n1,2\n');
  assert.throws(() => unzip(Buffer.from('not a zip at all, just some text')), /not a zip/);
});

test('parseCsv handles a BOM, quotes, commas in quotes and CRLF', () => {
  const rows = parseCsv('\ufeffField,LongName\r\nPOP,"Population, total"\r\nQ,"He said ""hi"""\r\n');
  assert.deepEqual(rows, [{ Field: 'POP', LongName: 'Population, total' }, { Field: 'Q', LongName: 'He said "hi"' }]);
});

test('normPlace and countyKey match the site (ebtnearby scripts/lib/census.mjs)', () => {
  assert.equal(normPlace("Prince George's County"), 'prince georges county');
  assert.equal(normPlace('Doña Ana County'), 'dona ana county');
  assert.equal(countyKey('St. Mary Parish', 'Louisiana'), 'st mary parish|louisiana');
});

test('rollup uses 1 mile for urban tracts and 10 miles for rural ones; NULL counts as 0', () => {
  const tracts = lramTracts([
    { CensusTract: '1001020100', State: 'Alabama', County: 'Autauga County', Urban: '1', Pop2010: '1000', lapop1: '400', lapop10: 'NULL' },
    { CensusTract: '1001020200', State: 'Alabama', County: 'Autauga County', Urban: '0', Pop2010: '1000', lapop1: '900', lapop10: '100' },
    { CensusTract: '1001020300', State: 'Alabama', County: 'Autauga County', Urban: '1', Pop2010: '2000', lapop1: 'NULL', lapop10: 'NULL' },
    { CensusTract: '1003010100', State: 'Alabama', County: 'Baldwin County', Urban: '1', Pop2010: '0', lapop1: '0', lapop10: '0' },
  ]);
  const r = rollup(tracts);
  const a = r.counties.get('autauga county|alabama');
  assert.deepEqual({ pop: a.pop, far: a.far, fips: a.fips }, { pop: 4000, far: 500, fips: '01001' });
  assert.equal(r.counties.has('baldwin county|alabama'), false, 'tracts with no people are skipped');
  const out = merge({ lram: r });
  assert.equal(out.counties['autauga county|alabama'].lram, 12.5);
  assert.equal(out.states.alabama.lram, 12.5);
});

test('SRAM joins the general file by padded tract id and keeps 2024 county names', () => {
  const dist = [{ CensusTract20: '09001010101', State: 'Connecticut', County20: 'Fairfield County', County24: 'Western Connecticut Planning Region', SD_SRAM_lapop1: '50', SD_SRAM_lapop10: '0' }];
  const gen = [{ CensusTract20: '9001010101', Urban: '1', POP2020: '200' }];
  const s24 = rollup(sramTracts(dist, gen, 'County24'), { withFips: false });
  const s20 = rollup(sramTracts(dist, gen, 'County20'));
  const out = merge({ sram: [s20, s24] });
  assert.equal(out.counties['western connecticut planning region|connecticut'].sram, 25);
  assert.equal(out.counties['western connecticut planning region|connecticut'].fips, undefined);
  assert.equal(out.counties['fairfield county|connecticut'].fips, '09001');
});
