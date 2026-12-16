import assert from 'node:assert/strict';
import test from 'node:test';
import { cmmsMetrics, CmmsSensorReport, indexCmmsSensorReports } from './cmms-report';

const now = new Date('2026-12-16T12:00:00Z');
const period = { from: new Date('2026-12-01T00:00:00Z'), to: now, staleAfterHours: 24 };
const point = (asset_id: string, rms: unknown, timestamp: unknown, org_id = 'tenant') =>
  ({ asset_id, org_id, composite_id: 'sensor', velocity: { Axial: { rms, timestamp } } });

test('indexed report histories preserve full metrics for overlapping scopes, ties and missing readings', () => {
  const reports: CmmsSensorReport[] = [
    { createdOn: '2026-12-10', assetId: 'fallback', endpointRMSData: [
      point('a', 20, '2026-12-09'), point('b', 4, '2026-12-10'),
      { composite_id: 'fallback', velocity: { Axial: { rms: 1, timestamp: '2026-12-10' } } }
    ] },
    { createdOn: '2026-12-16', endpointRMSData: [point('a', 3, '2026-12-16'), point('b', 2, '2026-12-16')] },
    { createdOn: '2026-12-16', endpointRMSData: [point('a', null, '2026-12-16'), point('b', 999, '2026-12-16', 'other')] },
    { createdOn: '2026-12-17', endpointRMSData: [point('a', 1000, '2026-12-16')] },
    { createdOn: 'invalid', endpointRMSData: [point('a', 2000, '2026-12-16')] },
    { createdOn: '2026-12-16', endpointRMSData: [point('b', 3000, '2026-12-17')] },
    { createdOn: '2026-12-16', top_level_asset_id: 'root', endpointRMSData: [
      { composite_id: 'root-sensor', velocity: { Vertical: { rms: 0 } } }
    ] },
    { createdOn: '2026-12-16' }
  ];
  const before = structuredClone(reports);
  const indexed = indexCmmsSensorReports(reports);
  for (const ids of [[], ['a'], ['b'], ['b', 'a'], ['fallback', 'root'], ['a', 'b', 'fallback', 'root'], ['missing']]) {
    const scope = new Set(ids);
    assert.deepEqual(cmmsMetrics([], [], indexed(scope), scope, 'tenant', period, now),
      cmmsMetrics([], [], reports, scope, 'tenant', period, now));
  }
  assert.deepEqual(reports, before, 'indexing does not mutate model results');
  assert.equal(indexed(new Set(['a']))[0].endpointRMSData!.length, 1);
  assert.deepEqual(indexed(new Set(['missing'])), []);
});

test('index visits each report point once rather than once per summary', () => {
  let reads = 0;
  const reading = { get asset_id() { reads++; return 'a'; }, velocity: {} };
  const indexed = indexCmmsSensorReports([{ endpointRMSData: [reading] }]);
  assert.equal(reads, 1);
  for (let i = 0; i < 20; i++) indexed(new Set(['a']));
  assert.equal(reads, 1);
});
