'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  foldVietnamese,
  normalizeCompact,
  tokenizeQuery,
  expandToken,
  rankSmartVehicleMatches,
  highlightSmartMatch,
} = require('../public/js/smart-vehicle-search');
const {
  OTHER_SHOWROOMS_CATALOG,
  searchOtherShowroomsCatalog,
  searchOtherShowroomsWithMeta,
} = require('../public/js/other-showrooms-data');

const SAMPLE_CATALOG = [
  { id: '1', modelName: 'Ford Ranger', name: 'Wildtrak 2.0L Bi-Turbo 4x4 AT', code: 'RNG-WT' },
  { id: '2', modelName: 'Ford Ranger', name: 'XLS 2.0L 4x2 AT', code: 'RNG-XLS' },
  { id: '3', modelName: 'Ford Everest', name: 'Platinum 2.0L Bi-Turbo 4x4 AT', code: 'EV-PLAT' },
  { id: '4', modelName: 'Ford Everest', name: 'Titanium+ 2.0L Bi-Turbo 4x4 AT', code: 'EV-TIT+' },
  { id: '5', modelName: 'Ford Territory', name: 'Titanium X 1.5L EcoBoost', code: 'TER-TITX' },
  { id: '6', modelName: 'Ford Explorer', name: 'Limited 2.3L EcoBoost 4WD', code: 'EXP-LTD' },
  { id: '7', modelName: 'Ford Transit', name: 'Trend 16 Chỗ 2.3L TDCi', code: 'TRN-TRD' },
];

const getSampleFields = v => ({
  primary: `${v.modelName} ${v.name}`,
  code: v.code,
});

test('smart search handles Vietnamese accents, compact punctuation, multi-token, and shorthand aliases', () => {
  assert.equal(foldVietnamese('Bản Đặc Biệt 16 Chỗ'), 'ban dac biet 16 cho');
  assert.equal(normalizeCompact('Bi-Turbo 2.0L 4x4'), 'biturbo20l4x4');
  assert.deepEqual(tokenizeQuery('  bán tải  wt  '), ['ranger', 'wt']);
  assert.deepEqual(expandToken('wt'), ['wt', 'wildtrak']);

  const wt = rankSmartVehicleMatches(SAMPLE_CATALOG, 'wt', getSampleFields);
  assert.equal(wt.isFuzzy, false);
  assert.equal(wt.items[0].id, '1');

  const multi = rankSmartVehicleMatches(SAMPLE_CATALOG, 'ranger 4x4', getSampleFields);
  assert.equal(multi.items.length, 1);
  assert.equal(multi.items[0].id, '1');

  const compact = rankSmartVehicleMatches(SAMPLE_CATALOG, 'ev plat biturbo', getSampleFields);
  assert.equal(compact.isFuzzy, false);
  assert.equal(compact.items[0].id, '3');

  const viTransit = rankSmartVehicleMatches(SAMPLE_CATALOG, '16 chỗ', getSampleFields);
  assert.equal(viTransit.items[0].id, '7');

  const exactCode = rankSmartVehicleMatches(SAMPLE_CATALOG, 'EV-TIT+', getSampleFields);
  assert.equal(exactCode.items[0].id, '4');
});

test('smart search falls back to bounded fuzzy match on gentle typos and rejects garbage queries', () => {
  const typo1 = rankSmartVehicleMatches(SAMPLE_CATALOG, 'evrest', getSampleFields);
  assert.equal(typo1.isFuzzy, true);
  assert.ok(typo1.items.every(v => v.modelName === 'Ford Everest'));

  const typo2 = rankSmartVehicleMatches(SAMPLE_CATALOG, 'wildtrack', getSampleFields);
  assert.equal(typo2.isFuzzy, true);
  assert.equal(typo2.items[0].id, '1');

  const typo3 = rankSmartVehicleMatches(SAMPLE_CATALOG, 'teritory', getSampleFields);
  assert.equal(typo3.isFuzzy, true);
  assert.equal(typo3.items[0].id, '5');

  const nope1 = rankSmartVehicleMatches(SAMPLE_CATALOG, 'KhongCoXeNay999', getSampleFields);
  assert.equal(nope1.isFuzzy, false);
  assert.equal(nope1.items.length, 0);

  const nope2 = rankSmartVehicleMatches(SAMPLE_CATALOG, 'Xe tu go khong ton tai', getSampleFields);
  assert.equal(nope2.isFuzzy, false);
  assert.equal(nope2.items.length, 0);
});

test('highlightSmartMatch escapes HTML safely and preserves Vietnamese diacritics inside marks', () => {
  const safe = highlightSmartMatch('<script>alert(1)</script> Ford Wildtrak', 'wt');
  assert.equal(safe.includes('<script>'), false);
  assert.match(safe, /&lt;script&gt;/);
  assert.match(safe, /<mark class="pmf-search-mark">Wildtrak<\/mark>/);

  const viMark = highlightSmartMatch('Transit Trend 16 Chỗ', '16 cho');
  assert.match(viMark, /Transit/);
});

test('other-showrooms catalog uses smart search with aliases, typos, default open list, and zero false matches', () => {
  assert.ok(OTHER_SHOWROOMS_CATALOG.length >= 35);
  assert.ok(new Set(OTHER_SHOWROOMS_CATALOG.map(r => r.showroom)).size >= 7);
  const def = searchOtherShowroomsWithMeta('');
  assert.equal(def.isDefault, true);
  assert.equal(def.items.length, OTHER_SHOWROOMS_CATALOG.length);

  const wtMatches = searchOtherShowroomsCatalog('wt');
  assert.ok(wtMatches.some(r => r.variant.includes('Wildtrak')));

  const biturboMatches = searchOtherShowroomsCatalog('biturbo plat');
  assert.ok(biturboMatches.length >= 2);
  assert.ok(biturboMatches.some(r => r.showroom === 'Cao Thắng Ford'));

  const fuzzy = searchOtherShowroomsWithMeta('evrest');
  assert.equal(fuzzy.isFuzzy, true);
  assert.ok(fuzzy.items.every(r => r.model === 'Everest'));

  assert.equal(searchOtherShowroomsCatalog('KhongCoXeNay999').length, 0);
});

test('reporting search expands model shorthand and keeps SQL parameter binding intact', async () => {
  const { createReportingStore } = require('../src/modules/reporting/store');
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      return {
        rows: [{
          total: 1,
          type: 'model',
          id: '11111111-1111-4111-8111-111111111111',
          label: 'RANGER - Ford Ranger',
          status: 'active',
          target_path: '/vehicle-models/11111111-1111-4111-8111-111111111111',
        }],
      };
    },
  };
  const store = createReportingStore(db);
  const res = await store.search(null, {
    q: 'wt',
    allowedTypes: ['model'],
    scopes: { model: { kind: 'all' } },
    page: 1,
    pageSize: 20,
  });
  assert.equal(res.total, 1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].params.includes('%wildtrak%'));
  assert.match(calls[0].sql, /EXISTS \(SELECT 1 FROM public\.vehicle_variants vv/);
});
