import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mongoose, { Types } from 'mongoose';
import { cmmsDataService } from './cmms-data.service';
import { AssetModel } from '../../assets/models/asset.model';
import { LocationModel } from '../../locations/models/location.model';
import { ReportAssetModel } from '../models/assetReport.model';

const port = Number(process.env.CMMS_CACHE_TEST_MONGO_PORT);
const isolated = Number.isInteger(port) && port >= 10000 && port <= 65535;

test('isolated report queries preserve overlapping hierarchy summaries and tenant history boundaries', { skip: !isolated }, async t => {
  const fixture = 'cmms_report_test_' + randomUUID().replaceAll('-', '');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + fixture, {
    serverSelectionTimeoutMS: 2500, autoIndex: false, autoCreate: false
  });
  t.after(async () => {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  const account = new Types.ObjectId(), foreign = new Types.ObjectId();
  const root = new Types.ObjectId(), nested = new Types.ObjectId(), foreignLocation = new Types.ObjectId();
  const train = new Types.ObjectId(), component = new Types.ObjectId(), foreignAsset = new Types.ObjectId();
  // Collection inserts intentionally isolate read/query behavior from creation
  // validation and side effects; all reads below use the real service models.
  await LocationModel.collection.insertMany([
    { _id: root, account_id: account, visible: true, top_level: true, location_name: 'Root' },
    { _id: nested, parent_id: root, account_id: account, visible: true, top_level: true, location_name: 'Nested' },
    { _id: foreignLocation, account_id: foreign, visible: true, top_level: true, location_name: 'Foreign' }
  ]);
  await AssetModel.collection.insertMany([
    { _id: train, account_id: account, visible: true, top_level: true, locationId: nested, asset_name: 'Train' },
    { _id: component, account_id: account, visible: true, parent_id: train, top_level_asset_id: train, locationId: nested, asset_name: 'Component' },
    { _id: foreignAsset, account_id: foreign, visible: true, top_level: true, locationId: nested, asset_name: 'Foreign asset' }
  ]);
  const now = new Date(), older = new Date(now.getTime() - 48 * 3600000);
  const point = (rms: number, org = String(account), asset = String(component)) => ({
    asset_id: asset, org_id: org, composite_id: 'fixture-sensor', velocity: { Axial: { rms, timestamp: now } }
  });
  await ReportAssetModel.collection.insertMany([
    { accountId: account, visible: true, top_level_asset_id: train, createdOn: older, endpointRMSData: [point(12)] },
    { accountId: account, visible: true, top_level_asset_id: train, createdOn: now, endpointRMSData: [point(3), point(999, String(foreign))] },
    { accountId: foreign, visible: true, top_level_asset_id: train, createdOn: now, endpointRMSData: [point(9999)] },
    { accountId: account, visible: false, top_level_asset_id: train, createdOn: now, endpointRMSData: [point(99999)] }
  ]);
  const result = await cmmsDataService.getData({ org_id: String(account), location_ids: [String(root), String(nested)] }, account);
  assert.equal(result.locations.length, 2);
  for (const location of result.locations) {
    assert.equal(location.asset_data.length, 1);
    assert.equal(location.asset_data[0]._id, String(train));
    assert.equal(location.asset_data[0].child_assets.length, 1);
    assert.equal(location.asset_data[0].child_assets[0]._id, String(component));
    for (const summary of [location.summary, location.asset_data[0].summary]) {
      assert.equal(summary.peak_endpoint_rms_mm_s, 12);
      assert.equal(summary.data_quality_flag, 'RECENT');
    }
  }
  assert.equal('peak_endpoint_rms_mm_s' in result.week_total_snapshot, false, 'tab totals retain maintenance-only fields');
  assert.equal(result.cmms_summary.length, 2, 'overlapping requested locations retain their displayed train rows');
  await assert.rejects(cmmsDataService.getData({ org_id: String(foreign), location_ids: [String(root)] }, account), { status: 403 });
  await assert.rejects(cmmsDataService.getData({ org_id: String(account), location_ids: [String(foreignLocation)] }, account), { status: 404 });
});
