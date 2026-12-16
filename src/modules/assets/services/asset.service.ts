import { AssetModel } from '../models/asset.model';
import { MapUserAssetLocationModel } from "../../mappings/models/mapUserLocation.model";
import { mapUserToAssetService } from "../../mappings/services/userAsset.service";
import { processorAPIService } from './processor-api.service';
import { helperService } from '../../../common/utils/helper';
import { WorkOrderModel } from '../../work-orders/models/workOrder.model';
import { ObservationModel } from '../models/observation.model';
import { ReportAssetModel } from '../../reports/models/assetReport.model';
import { InspectionModel } from '../../maintenance/models/inspection.model';
import { WorkRequestModel } from '../../work-orders/models/workRequest.model';
import { LocationModel } from '../../locations/models/location.model';

import { withTransaction } from "../../../common/utils/transaction.helper";
import { Cacheable } from '../../../core/cache/decorators/cacheable.decorator';
import { CacheKeys, CacheTTL } from '../../../core/cache/cache.keys';
import { generateDeterministicObjectKey } from '../../../core/cache/cache-helper';
import { subscriptionLimitService } from '../../company/services/subscriptionLimit.service';
import { createReviewedAssetTrain } from './asset-train-creation';
import { UserModel } from '../../users/models/user.model';
import { externalAPI } from '../../../core/config/env.config';
import { requireProcessorBaseUrl } from '../../../common/utils/processor-url';
import { buildChildComponent, componentIdentityForUpdate, deleteConfirmedChild } from './asset-component-management';
<<<<<<< HEAD:src/modules/assets/services/asset.service.ts
import { getComponentDefinition } from '../catalog/asset-train-catalog';
=======
import { getComponentDefinition } from '../../catalog/asset-train-catalog';
import { assetNotificationSettingsFromAlarmType } from '../../transaction/mapUserAsset/notifications';
>>>>>>> origin/master:src/masters/asset/asset.service.ts
class AssetService {
  async validateAssignedUsers(accountId: any, rawUserIds: unknown, session?: any): Promise<string[]> {
    if (!Array.isArray(rawUserIds) || !rawUserIds.length) {
      throw Object.assign(new Error('Select at least one user.'), { status: 400 });
    }
    const userIds = [...new Set(rawUserIds.map((id: unknown) =>
      String(helperService.validateObjectId(String(id)))
    ))];
    let query = UserModel.countDocuments({
      _id: { $in: userIds.map(id => helperService.validateObjectId(id)) },
      account_id: accountId
    });
    if (session) query = query.session(session);
    if (await query !== userIds.length) {
      throw Object.assign(new Error('One or more selected users are not available in this account.'), { status: 400 });
    }
    return userIds;
  }

  async createChildComponent(rootId: string, body: any, accountId: any, userId: any, token: string) {
    requireProcessorBaseUrl(externalAPI.URL);
    const root = await AssetModel.findOne({ _id: rootId, account_id: accountId, visible: true }).lean();
    const mappings = await MapUserAssetLocationModel.find({ assetId: rootId, account_id: accountId }).lean();
    const plan = buildChildComponent(root, body, accountId, userId, mappings);
    const descendants = await this.getAllChildAssetsRecursive(rootId, accountId);
    if (descendants.length >= 1999) {
      throw Object.assign(new Error('An asset train may contain at most 2,000 assets including the parent.'), { status: 400 });
    }
    if (descendants.some(child => String(child.parent_id) === rootId
      && String(child.asset_name).trim().toLowerCase() === plan.asset.asset_name.toLowerCase())) {
      throw Object.assign(new Error('A child component with this name already exists.'), { status: 400 });
    }
    await new AssetModel(plan.asset).validate();
    try {
      await withTransaction(async session => {
        await subscriptionLimitService.assertCanCreate(accountId, 'asset', 1, session);
        await AssetModel.insertMany([plan.asset], { session, ordered: true });
        if (plan.mappings.length) await mapUserToAssetService.createMapUserAssets(plan.mappings, session);
      });
      const response = await processorAPIService.setAssetHealthStatus([{ assetId: plan.asset._id }], accountId, userId, token);
      if (response?.status === false) throw Object.assign(new Error('The processor could not initialize component health.'), { status: 502 });
      const data = await this.getAllAssets({ _id: plan.asset._id, account_id: accountId, visible: true });
      if (!data.length) throw new Error('The new component could not be loaded.');
      return data;
    } catch (error) {
      await MapUserAssetLocationModel.deleteMany({ account_id: accountId, assetId: plan.asset._id });
      await AssetModel.deleteOne({ account_id: accountId, _id: plan.asset._id });
      throw error;
    }
  }

  async removeChildComponent(rootId: string, childId: string, accountId: any, userId: any, token: string, confirmed: boolean, environment?: string) {
    if (!confirmed) throw Object.assign(new Error('Confirm deletion of the component and all associated endpoints.'), { status: 400 });
    const root = await AssetModel.findOne({ _id: rootId, account_id: accountId, visible: true, top_level: true }).lean();
    const child = await AssetModel.findOne({ _id: childId, parent_id: rootId, account_id: accountId, visible: true }).lean();
    if (!root || root.parent_id || !child || (!child.diagnostic_component_key && !getComponentDefinition(child.asset_type))) {
      throw Object.assign(new Error('A direct child component in this asset train is required.'), { status: 404 });
    }
    if (await AssetModel.exists({ parent_id: childId, account_id: accountId, visible: true })) {
      throw Object.assign(new Error('This component contains child assets. Remove those children before deleting the component.'), { status: 409 });
    }
    return deleteConfirmedChild(childId, {
      deleteEndpoints: () => processorAPIService.deleteChildComponent(rootId, childId, token, userId, environment),
      hideChild: async () => { await this.removeById({ _id: child._id, account_id: accountId }, userId, [childId]); }
    });
  }

  async createAssetTrain(body: any, accountId: any, userId: any, token: string) {
    return createReviewedAssetTrain(body, accountId, userId, {
      preflight: async plan => {
        requireProcessorBaseUrl(externalAPI.URL);
        const root = plan.assets[0];
        const location = await LocationModel.exists({ _id: root.locationId, account_id: accountId, visible: true });
        if (!location) {
          throw Object.assign(new Error('The selected location is unavailable in your account.'), { status: 400 });
        }
        const users = [...new Set(plan.mappings.map(mapping => mapping.userId))];
        const userCount = await UserModel.countDocuments({ _id: { $in: users }, account_id: accountId });
        if (userCount !== users.length) {
          throw Object.assign(new Error('All selected users must belong to your account.'), { status: 400 });
        }
        // Validate every document before the first database write.
        for (const asset of plan.assets) await new AssetModel(asset).validate();
      },
      persist: async plan => {
        await withTransaction(async session => {
          await subscriptionLimitService.assertCanCreate(accountId, 'asset', plan.assets.length, session);
          await AssetModel.insertMany(plan.assets, { session, ordered: true });
          await mapUserToAssetService.createMapUserAssets(plan.mappings, session);
        });
      },
      initializeHealth: async plan => {
        const response = await processorAPIService.setAssetHealthStatus(plan.mappings, accountId, userId, token);
        if (response?.status === false) {
          throw Object.assign(new Error('The processor could not initialize asset health.'), { status: 502 });
        }
      },
      readRoot: rootId => this.getAllAssets({ _id: rootId, account_id: accountId, visible: true }),
      rollback: async ids => {
        const match = { account_id: accountId, assetId: { $in: ids } };
        await MapUserAssetLocationModel.deleteMany(match);
        await AssetModel.deleteMany({ account_id: accountId, _id: { $in: ids } });
      }
    });
  }

  @Cacheable((args) => {
    const match = args[0] || {};
    if (!match.account_id) return null; // Uncachable without account isolation

    // Completely hash the exact match query to prevent [object Object] generic duplication
    const queryHash = generateDeterministicObjectKey(match);
    return CacheKeys.assetListQuery(String(match.account_id), queryHash);
  }, CacheTTL.ASSET_LIST)
  async getAllAssets(match: any) {
    const assetsData = await AssetModel.find(match).lean().populate([
        { path: 'locationId', model: "Schema_Location", select: 'id location_name location_type top_level parent_id visible assigned_to', match: { visible: true } },
        { path: 'parent_id', model: "Schema_Asset", select: 'id asset_name asset_type asset_model top_level parent_id visible', match: { visible: true } }
    ]);
    if (!assetsData.length) return [];

    const assetsIds = assetsData.map((asset: any) => asset._id);
    const mapData = await MapUserAssetLocationModel.find({
        assetId: { $in: assetsIds },
        userId: { $exists: true }
    }).populate([{ path: 'userId', model: "Schema_User", select: 'id firstName lastName email username user_role user_profile_img user_status' }]);

    const mappingsByAsset = new Map<string, any[]>();
    mapData.forEach(map => {
        const aId = String(map.assetId);
        if (!mappingsByAsset.has(aId)) {
            mappingsByAsset.set(aId, []);
        }
        if (map.userId) {
            mappingsByAsset.get(aId)?.push(map.userId);
        }
    });

    const result: any = assetsData.map((doc: any) => {
      const obj = helperService.toPlainObject(doc);
      const id = String(obj._id);

      if (obj.locationId) {
        obj.locationId.id = obj.locationId._id;
      }
      if (obj.parent_id) {
        obj.parent_id.id = obj.parent_id._id;
      }
      obj.id = id;
      obj.userList = mappingsByAsset.get(id) || [];
      return obj;
    });

    return result;
  }

  async buzzerAssetList(match: any): Promise<any> {
    return await AssetModel.find(match).select('id asset_name isBuzzerActive').lean();
  }

  async updateBuzzerAssetList(body: any) {
    if (!body.length) return;
    const bulkOps = body.map((item: any) => ({
        updateOne: {
            filter: { _id: helperService.validateObjectId(String(item.id)) },
            update: { isBuzzerActive: item.isBuzzerActive }
        }
    }));
    await AssetModel.bulkWrite(bulkOps);
  }


  async getAllChildAssetIDs(assetId: any, sessionOrAccountId?: any, visited = new Set<string>()): Promise<string[]> {
    const assetKey = String(assetId);
    if (visited.has(assetKey)) return [];
    visited.add(assetKey);

    const isSession = sessionOrAccountId && (typeof sessionOrAccountId.hasEnded === 'function' || sessionOrAccountId.constructor?.name === 'ClientSession' || sessionOrAccountId.session);
    const session = isSession ? sessionOrAccountId : undefined;
    const account_id = !isSession ? sessionOrAccountId : undefined;

    const validatedParentId = helperService.validateObjectId(String(assetId));
    const match: any = { parent_id: validatedParentId, visible: true };
    if (account_id) match.account_id = account_id;

    const query = AssetModel.find(match).select('_id').lean();
    if (session) {
      query.session(session);
    }
    const children = await query;

    if (!children || children.length === 0) {
      return [String(assetId)];
    }
    const allChildIds: string[] = [];
    for (const child of children) {
      const subChildIds = await this.getAllChildAssetIDs(child._id, sessionOrAccountId, visited);
      allChildIds.push(...subChildIds);
    }
    return [String(assetId), ...allChildIds];
  };

  async getAssetsTreeData(match: any): Promise<any> {
    const asset_type_list: string[] = ["Rigid", "Flexible"];
    match.asset_type = { $nin: asset_type_list };
    const allAssets = await AssetModel.aggregate([
      { $match: match },
      {
        $lookup: {
          from: LocationModel.collection.name,
          let: { locationId: '$locationId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$locationId'] } } },
            { $project: { _id: 1, id: "$_id", location_name: 1, location_type: 1, visible: 1 } },
          ],
          as: 'locationData'
        }
      },
      { $unwind: { path: '$locationData', preserveNullAndEmptyArrays: true } }
    ]);
    if (!allAssets.length) {
      throw Object.assign(new Error("No records found"), { status: 404 });
    }
    const data = await this.buildAssetsTree(allAssets);
    return data;
  };

  buildAssetsTree = async (assets: any[]) => {
    if (!Array.isArray(assets) || !assets.length) return [];
    const childrenMap = new Map<string, any[]>();
    const rootNodes: any[] = [];
    for (const asset of assets) {
      const parent = asset.parent_id ? String(asset.parent_id) : null;
      if (!parent) {
        rootNodes.push(asset);
      }
      const parentKey = parent ?? "ROOT";
      if (!childrenMap.has(parentKey)) {
        childrenMap.set(parentKey, []);
      }
      childrenMap.get(parentKey)?.push(asset);
    }
    const attachChildren = (node: any) => {
      const nodeId = String(node._id);
      node.id = nodeId;
      node.childs = (childrenMap.get(nodeId) || []).map((child) =>
        attachChildren(child)
      );
      return node;
    };
    return rootNodes.map((root) => attachChildren(root));
  };

  async updateAssetImageById(
    id: any,
    payload: { image_path?: string; images?: object[] },
    user_id: any,
    account_id: any,
  ) {
    const update: any = { $set: { updatedBy: user_id } };
    if (payload.image_path !== undefined) {
      update.$set.image_path = payload.image_path;
    }
    if (payload.images?.length) {
      // The caller sends only newly uploaded attachments. Append atomically so
      // simultaneous uploads do not overwrite one another's attachments.
      update.$push = { images: { $each: payload.images } };
    }
    return await AssetModel.findOneAndUpdate(
      { _id: id, account_id, visible: true },
      update,
      { returnDocument: 'after', runValidators: true },
    );
  }

  async removeById(match: any, userID: any, confirmedIds?: string[]) {
    return await withTransaction(async (session) => {
      const parentId = String(match._id);
      const account_id = match.account_id;
      const childAssets = confirmedIds ? [] : await this.getAllChildAssetsRecursive(parentId, account_id);
      const totalIds = confirmedIds || [parentId, ...childAssets.map(a => String(a._id))];
      const objectIds = helperService.validateObjectIds(totalIds);

      const updateQuery = { $set: { visible: false, updatedBy: userID } };

      await WorkOrderModel.updateMany({ wo_asset_id: { $in: objectIds } }, updateQuery, { session });
      await ObservationModel.updateMany({ assetId: { $in: objectIds } }, updateQuery, { session });
      await ReportAssetModel.updateMany({ assetId: { $in: objectIds } }, updateQuery, { session });
      await InspectionModel.updateMany({ asset_id: { $in: objectIds } }, updateQuery, { session });
      await WorkRequestModel.updateMany({ asset_id: { $in: objectIds } }, updateQuery, { session });

      await MapUserAssetLocationModel.deleteMany({ assetId: { $in: objectIds }, account_id }, { session });
      // Hide last so partial failures on standalone Mongo can be retried.
      await AssetModel.updateMany({ _id: { $in: objectIds }, account_id }, updateQuery, { session });
<<<<<<< HEAD:src/modules/assets/services/asset.service.ts
      return true;
    });
  };

  async deleteAsset(id: string): Promise<any> {
    const childAssets = await AssetModel.find({ parent_id: id });
    if (childAssets && childAssets.length > 0) {
      for (const asset of childAssets) {
        await mapUserToAssetService.removeAssetMapping(`${asset._id}`);
      }
      await AssetModel.deleteMany({ parent_id: id });
    }
    await mapUserToAssetService.removeAssetMapping(id);
    return await AssetModel.deleteOne({ _id: id });
  }

  async getAssetDataSensorList(match: any): Promise<any> {

    const data = await AssetModel.find(match)
      .select('_id asset_name top_level_asset_id locationId account_id')
      .populate([
      { path: 'locationId', model: "Schema_Location", select: 'id location_name' },
      { path: 'top_level_asset_id', model: "Schema_Asset", select: 'id asset_name' },
      { path: 'account_id', model: "Schema_Account", select: 'id account_name' }
      ])
      .lean();
    const result = data.map((doc: any) => {

      return {
        "asset_id": doc._id,
        "asset_name": doc.asset_name,
        "top_level_asset_id": doc.top_level_asset_id ? doc.top_level_asset_id._id : "",
        "top_level_asset_name": doc.top_level_asset_id ? doc.top_level_asset_id?.asset_name : "NA",
        "location_id": doc.locationId ? doc.locationId._id : "",
        "location_name": doc.locationId ? doc.locationId.location_name : "NA",
        "company_name": doc.account_id ? doc.account_id.account_name : "NA"
      };
    })
    return result;
  }

  async createAssetOld(body: any, account_id: any, user_id: any): Promise<any> {
    await subscriptionLimitService.assertCanCreate(account_id, 'asset');
    let assetClass = body.asset_class || 'class_3';
    let topLevelAssetId = body.top_level_asset_id;

    if (body.parent_id) {
      const parentAsset: any = await AssetModel.findById(helperService.validateObjectId(String(body.parent_id))).lean();
      if (parentAsset) {
        if (parentAsset.asset_class) {
          assetClass = parentAsset.asset_class;
        }
        if (!topLevelAssetId) {
          topLevelAssetId = parentAsset.top_level ? parentAsset._id : (parentAsset.top_level_asset_id || parentAsset._id);
        }
      }
    }

    const data: any = new AssetModel({
      ...body,
      asset_class: assetClass,
      top_level_asset_id: topLevelAssetId,
      account_id,
      createdBy: user_id
    });
    data.top_level_asset_id = data.top_level_asset_id ? data.top_level_asset_id : data._id;
    return await data.save();
  }

  async getAssetHierarchyNode(id: any, account_id: any): Promise<any> {
    return await AssetModel.findOne({ _id: id, account_id, visible: true })
      .select('_id parent_id top_level top_level_asset_id locationId')
      .lean();
  }

  async updateAssetOld(id: any, body: any, user_id: any, account_id?: any): Promise<any> {
    return await withTransaction(async (session) => {
      const validatedId = helperService.validateObjectId(String(id));
      const filter: any = { _id: validatedId, visible: true };
      if (account_id) filter.account_id = account_id;
      const existingAsset: any = await AssetModel.findOne(filter).session(session).lean();
=======
      return true;
    });
  };

  async deleteAsset(id: string): Promise<any> {
    const childAssets = await AssetModel.find({ parent_id: id });
    if (childAssets && childAssets.length > 0) {
      for (const asset of childAssets) {
        await mapUserToAssetService.removeAssetMapping(`${asset._id}`);
      }
      await AssetModel.deleteMany({ parent_id: id });
    }
    await mapUserToAssetService.removeAssetMapping(id);
    return await AssetModel.deleteOne({ _id: id });
  }

  async getAssetDataSensorList(match: any): Promise<any> {
    const data = await AssetModel.find(match).lean().populate([
      { path: 'locationId', model: "Schema_Location", select: 'id location_name' },
      { path: 'top_level_asset_id', model: "Schema_Asset", select: 'id asset_name' },
      { path: 'account_id', model: "Schema_Account", select: 'id account_name' }
    ]);
    if (data.length === 0) {
      throw Object.assign(new Error('No records found'), { status: 404 });
    }
    const result = data.map((doc: any) => {
      doc = helperService.toPlainObject(doc);
      return {
        "asset_id": doc._id,
        "asset_name": doc.asset_name,
        "top_level_asset_id": doc.top_level_asset_id ? doc.top_level_asset_id._id : "",
        "top_level_asset_name": doc.top_level_asset_id ? doc.top_level_asset_id?.asset_name : "NA",
        "location_id": doc.locationId ? doc.locationId._id : "",
        "location_name": doc.locationId ? doc.locationId.location_name : "NA",
        "company_name": doc.account_id ? doc.account_id.account_name : "NA"
      };
    });
    return result;
  }

  async createAssetOld(body: any, account_id: any, user_id: any): Promise<any> {
    await this.validateAssignedUsers(account_id, body.userIdList);
    await subscriptionLimitService.assertCanCreate(account_id, 'asset');
    let assetClass = body.asset_class || 'class_3';
    let topLevelAssetId = body.top_level_asset_id;

    if (body.parent_id) {
      const parentAsset: any = await AssetModel.findOne({
        _id: helperService.validateObjectId(String(body.parent_id)),
        account_id,
        visible: true
      }).lean();
      if (!parentAsset) {
        throw Object.assign(new Error('Parent asset not found'), { status: 404 });
      }
      if (parentAsset.asset_class) {
        assetClass = parentAsset.asset_class;
      }
      if (!topLevelAssetId) {
        topLevelAssetId = parentAsset.top_level ? parentAsset._id : (parentAsset.top_level_asset_id || parentAsset._id);
      }
    }

    const data: any = new AssetModel({
      ...body,
      asset_class: assetClass,
      top_level_asset_id: topLevelAssetId,
      account_id,
      createdBy: user_id
    });
    data.top_level_asset_id = data.top_level_asset_id ? data.top_level_asset_id : data._id;
    return await data.save();
  }

  async updateAssetOld(id: any, body: any, user_id: any, account_id: any): Promise<any> {
    return await withTransaction(async (session) => {
      const validatedId = helperService.validateObjectId(String(id));
      const existingAsset: any = await AssetModel.findOne({
        _id: validatedId,
        account_id,
        visible: true
      }).session(session).lean();
>>>>>>> origin/master:src/masters/asset/asset.service.ts
      if (!existingAsset) {
        throw Object.assign(new Error("Asset not found"), { status: 404 });
      }
      body = componentIdentityForUpdate(existingAsset, body);
<<<<<<< HEAD:src/modules/assets/services/asset.service.ts

      let targetAssetClass = body.asset_class || existingAsset.asset_class || 'class_1';

      // If the asset is a child asset (has parent_id), inherit asset_class from parent
      const parentId = body.parent_id || existingAsset.parent_id;
      if (parentId) {
        const parentAsset: any = await AssetModel.findById(helperService.validateObjectId(String(parentId))).session(session).lean();
        if (parentAsset && parentAsset.asset_class) {
          targetAssetClass = parentAsset.asset_class;
          body.asset_class = targetAssetClass;
        }
      } else if (body.asset_class) {
        targetAssetClass = body.asset_class;
      }

      await mapUserToAssetService.updateUserMapping(String(id), body.userIdList, [], [], session);
      await mapUserToAssetService.updateFlagOnAssetUpdate(String(id), body.userIdList, body.alarmType, session);

      const updated = await AssetModel.findOneAndUpdate(
        filter,
        { ...body, asset_class: targetAssetClass, updatedBy: user_id },
        { returnDocument: 'after', session }
      );

      // Cascade asset_class to all child and descendant assets
      if (targetAssetClass) {
        await this.updateAllChildAssetsClass(validatedId, targetAssetClass, user_id, session);
      }

      return updated;
    });
  }

  async updateAllChildAssetsClass(parentId: any, asset_class: string, user_id: any, session?: any): Promise<any> {
    const allChildIds = await this.getAllChildAssetIDs(parentId, session);
    const parentIdStr = String(parentId);
    const uniqueDescendantIds = [...new Set(allChildIds.filter(cid => String(cid) !== parentIdStr))];
    const descendantIds = uniqueDescendantIds.map(cid => helperService.validateObjectId(String(cid)));

    if (descendantIds.length > 0) {
      return await AssetModel.updateMany(
        { _id: { $in: descendantIds } },
        { $set: { asset_class, updatedBy: user_id } },
        { session }
      );
    }
  }

  async updateAllChildAssetsLocation(id: any, locationId: any, user_id: any, account_id: any): Promise<any> {
    const childAssets = await AssetModel.find({ parent_id: id, account_id, visible: true });
    if (childAssets && childAssets.length > 0) {
      for (const asset of childAssets) {
        await this.updateAllChildAssetsLocation(`${asset._id}`, locationId, user_id, account_id);
      }
      return await AssetModel.updateMany(
        { parent_id: id, account_id, visible: true },
        { locationId: locationId, updatedBy: user_id }
      );
    }
  }


  async deleteAssetsById(assetId: any) {
    const childData = await AssetModel.find({ parent_id: assetId });
    if (childData.length > 0) {
      for (const asset of childData) {
        await mapUserToAssetService.removeAssetMapping(`${asset._id}`);
      }
      await AssetModel.deleteMany({ _id: { $in: childData.map(doc => doc._id) } });
    }
    await AssetModel.deleteMany({ _id: assetId });
    await mapUserToAssetService.removeAssetMapping(assetId);
  }

  async getAllChildAssetsRecursive(parentId: string, account_id: any, visited = new Set<string>()): Promise<any[]> {
    if (visited.has(parentId)) return [];
    visited.add(parentId);
    const children = await AssetModel.find({ parent_id: parentId, account_id, visible: true }).lean();
    const all: any[] = [];
    for (const child of children) {
      if (child._id?.toString() === parentId) continue;
      all.push(child);
      const subChildren = await this.getAllChildAssetsRecursive(child._id.toString(), account_id, visited);
      all.push(...subChildren);
    }
    return all;
  };


  async makeAssetCopyRecursive(id: string, user_id: any, token: string, account_id: any, targetLocationId?: any, session?: any): Promise<any> {
    const dataExists: any = await AssetModel.find({
      _id: helperService.validateObjectId(String(id)),
      account_id,
      visible: true,
    }).session(session);
    if (!dataExists || dataExists.length === 0) return null;

    const sourceAsset = dataExists[0].toObject();
    const allChildren: any[] = await this.getAllChildAssetsRecursive(String(id), account_id);
    const idMap: Record<string, any> = {};

    const originalTopLevelId = sourceAsset.top_level ? sourceAsset._id : sourceAsset.top_level_asset_id;
    const parentForCopy = sourceAsset.parent_id ? sourceAsset.parent_id : undefined;

    const newParentId = await this.makeAssetCopyByIdWithChildren(
      sourceAsset,
      user_id,
      token,
      account_id,
      parentForCopy,
      idMap,
      null,
      session,
      targetLocationId
    );

    const newTopLevelId = sourceAsset.top_level ? newParentId : originalTopLevelId;
    idMap[`${sourceAsset._id}`] = newParentId;

    for (const child of allChildren) {
      const childObj = child.toObject ? child.toObject() : child;
      const newParent = idMap[childObj.parent_id?.toString()] || newParentId;
      const newChildId = await this.makeAssetCopyByIdWithChildren(
        childObj,
        user_id,
        token,
        account_id,
        newParent,
        idMap,
        newTopLevelId,
        session,
        targetLocationId
      );
      idMap[childObj._id.toString()] = newChildId;
    }

    await processorAPIService.setAssetHealthStatus(
      [{ assetId: newParentId }, ...allChildren.map((c) => ({ assetId: idMap[c._id.toString()] }))],
      account_id,
      user_id,
      token
    );

    return newParentId;
  }

  async cloneAssetsByLocation(oldLocationId: string, newLocationId: string, account_id: any, user_id: any, token: string, session?: any) {
    const topLevelAssets = await AssetModel.find({
      locationId: helperService.validateObjectId(oldLocationId),
      $or: [
        { parent_id: { $exists: false } },
        { parent_id: null },
        { top_level: true }
      ],
      visible: true,
      account_id
    }).session(session);

    for (const asset of topLevelAssets) {
      await this.makeAssetCopyRecursive(String(asset._id), user_id, token, account_id, newLocationId, session);
    }
  }

  async makeAssetCopyByIdWithChildren(sourceAsset: any, user_id: any, token: string, account_id: any, newParentId?: any, idMap?: any, newTopLevelId?: any, session?: any, newLocationId?: any): Promise<any> {
    return await withTransaction(async (innerSession) => {
      const activeSession = session || innerSession;
      await subscriptionLimitService.assertCanCreate(account_id, 'asset', 1, activeSession);
      const { createdAt, updatedAt, _id, id, ...rest } = sourceAsset;
      const cleanAsset = JSON.parse(JSON.stringify(rest));
      delete cleanAsset._id;
      delete cleanAsset.id;
      delete cleanAsset.createdAt;
      delete cleanAsset.updatedAt;
      if (!cleanAsset.asset_name) cleanAsset.asset_name = "Unnamed Asset";
      if (!cleanAsset.account_id) cleanAsset.account_id = account_id;
      const baseName = (sourceAsset.asset_name || "Asset").replace(/\s-\s(Copy|\(\d+\))$/, "");
      const escapedBaseName = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existingCount = await AssetModel.countDocuments({
        parent_id: newParentId || { $exists: false },
        account_id,
        asset_name: { $regex: `^${escapedBaseName} - Copy`, $options: "i" },
        visible: true
      }).session(activeSession);
      const newName = existingCount > 0 ? `${baseName} - Copy (${existingCount + 1})` : `${baseName} - Copy`;
      let topLevelRef: any = null;
      if (sourceAsset.top_level) {
        topLevelRef = undefined;
      } else if (newTopLevelId) {
        topLevelRef = newTopLevelId;
      } else {
        topLevelRef = sourceAsset.top_level_asset_id;
      }
      const newAssetData: any = {
        ...cleanAsset,
        asset_name: newName,
        asset_type: sourceAsset.asset_type || "Other",
        createdBy: user_id,
        updatedBy: undefined,
        account_id,
        visible: true,
        parent_id: newParentId ? helperService.validateObjectId(String(newParentId)) : undefined,
        top_level_asset_id: topLevelRef,
        locationId: newLocationId || sourceAsset.locationId
      };
      const newAsset = new AssetModel(newAssetData);
      const savedAsset: any = await newAsset.save({ session: activeSession });
      if (sourceAsset.top_level) {
        savedAsset.top_level_asset_id = savedAsset._id;
        await savedAsset.save({ session: activeSession });
      }
      let userList: any[] = [];
      try {
        const userMappings = await mapUserToAssetService.getDataByAssetId(`${sourceAsset.id || sourceAsset._id}`);
        userList = userMappings.map((doc: any) => doc.userId).filter(Boolean);
      } catch { }
      try {
        const endPointList: any = await processorAPIService.getEndPoints([`${sourceAsset.id || sourceAsset._id}`], token, user_id);
        if (endPointList?.data?.length > 0) {
          for (const item of endPointList.data) {
            const newEndPointPayload = {
              org_id: item.org_id,
              point_name: item.point_name,
              asset_id: savedAsset._id.toString(),
              mount_location: item.mount_location,
              rpm: item.rpm || "",
              bsf: item.bsf || "",
              ftf: item.ftf || "",
              bpfo: item.bpfo || "",
              bpfi: item.bpfi || "",
              bearing_number: item.bearing_number || "",
              parent_asset_id: newParentId || null
            };
            await processorAPIService.createEndPoint(newEndPointPayload, user_id, token);
          }
        }
      } catch (err) {
        console.error("Endpoint copy failed:", err);
      }
      if (userList.length > 0) {
        const mappedData = userList.map((u: any) => ({ assetId: savedAsset._id, userId: u, account_id }));
        await mapUserToAssetService.createMapUserAssets(mappedData, activeSession);

        if (newLocationId) {
          const locId = helperService.validateObjectId(String(newLocationId));
          const userIds = userList.map(u => helperService.validateObjectId(String(u)));
          for (const uId of userIds) {
            await MapUserAssetLocationModel.updateOne(
              { locationId: locId, userId: uId },
              { $set: { locationId: locId, userId: uId, account_id } },
              { upsert: true, session: activeSession }
            );
          }
        }
      }
      return savedAsset._id;
    }, session);
  };
}

export const assetService = new AssetService();
=======
      const assignedUsers = await this.validateAssignedUsers(account_id, body.userIdList, session);

      let targetAssetClass = body.asset_class || existingAsset.asset_class || 'class_1';

      // If the asset is a child asset (has parent_id), inherit asset_class from parent
      const parentId = body.parent_id || existingAsset.parent_id;
      if (parentId) {
        const parentAsset: any = await AssetModel.findOne({
          _id: helperService.validateObjectId(String(parentId)),
          account_id,
          visible: true
        }).session(session).lean();
        if (!parentAsset) {
          throw Object.assign(new Error("Parent asset not found"), { status: 404 });
        }
        if (parentAsset.asset_class) {
          targetAssetClass = parentAsset.asset_class;
          body.asset_class = targetAssetClass;
        }
      } else if (body.asset_class) {
        targetAssetClass = body.asset_class;
      }

      await mapUserToAssetService.updateUserMapping(String(id), assignedUsers, [], [], session);
      if (Array.isArray(body.alarmType)) {
        await mapUserToAssetService.updateFlagOnAssetUpdate(String(id), assignedUsers, body.alarmType, session);
      }

      const updated = await AssetModel.findOneAndUpdate(
        { _id: validatedId },
        { ...body, asset_class: targetAssetClass, updatedBy: user_id },
        { returnDocument: 'after', session }
      );

      // Cascade asset_class to all child and descendant assets
      if (targetAssetClass) {
        await this.updateAllChildAssetsClass(validatedId, targetAssetClass, user_id, session);
      }

      return updated;
    });
  }

  async updateAllChildAssetsClass(parentId: any, asset_class: string, user_id: any, session?: any): Promise<any> {
    const allChildIds = await this.getAllChildAssetIDs(parentId, session);
    const parentIdStr = String(parentId);
    const uniqueDescendantIds = [...new Set(allChildIds.filter(cid => String(cid) !== parentIdStr))];
    const descendantIds = uniqueDescendantIds.map(cid => helperService.validateObjectId(String(cid)));

    if (descendantIds.length > 0) {
      return await AssetModel.updateMany(
        { _id: { $in: descendantIds } },
        { $set: { asset_class, updatedBy: user_id } },
        { session }
      );
    }
  }

  async updateAllChildAssetsLocation(id: any, locationId: any, user_id: any): Promise<any> {
    const childAssets = await AssetModel.find({ parent_id: id });
    if (childAssets && childAssets.length > 0) {
      for (const asset of childAssets) {
        await this.updateAllChildAssetsLocation(`${asset._id}`, locationId, user_id);
      }
      return await AssetModel.updateMany({ parent_id: id }, { locationId: locationId, updatedBy: user_id });
    }
  }

  async deleteAssetsById(assetId: any) {
    const allChildIds = (await this.getAllChildAssetsRecursive(assetId, null)).map(c => c._id);
    const idsToDelete = [assetId, ...allChildIds];
    
    for (const id of idsToDelete) {
       await mapUserToAssetService.removeAssetMapping(id.toString());
    }

    await AssetModel.deleteMany({ _id: { $in: idsToDelete } });
  }

  async getAllChildAssetsRecursive(parentId: string, account_id: any): Promise<any[]> {
    const match: any = { _id: helperService.validateObjectId(parentId), visible: true };
    if (account_id) match.account_id = account_id;

    const result = await AssetModel.aggregate([
      { $match: match },
      {
        $graphLookup: {
          from: AssetModel.collection.name,
          startWith: '$_id',
          connectFromField: '_id',
          connectToField: 'parent_id',
          as: 'children',
          restrictSearchWithMatch: { visible: true, ...(account_id ? { account_id } : {}) }
        }
      }
    ]);

    return result.length > 0 ? result[0].children : [];
  };
  async makeAssetCopyRecursive(id: string, user_id: any, token: string, account_id: any, targetLocationId?: any, session?: any): Promise<any> {
    const dataExists: any = await AssetModel.find({
      _id: helperService.validateObjectId(String(id)),
      account_id,
      visible: true,
    }).session(session);
    if (!dataExists || dataExists.length === 0) return null;

    const sourceAsset = dataExists[0].toObject();
    const allChildren: any[] = await this.getAllChildAssetsRecursive(String(id), account_id);
    const idMap: Record<string, any> = {};
    
    const originalTopLevelId = sourceAsset.top_level ? sourceAsset._id : sourceAsset.top_level_asset_id;
    const parentForCopy = sourceAsset.parent_id ? sourceAsset.parent_id : undefined;

    const newParentId = await this.makeAssetCopyByIdWithChildren(
      sourceAsset,
      user_id,
      token,
      account_id,
      parentForCopy,
      idMap,
      null,
      session,
      targetLocationId
    );

    const newTopLevelId = sourceAsset.top_level ? newParentId : originalTopLevelId;
    idMap[`${sourceAsset._id}`] = newParentId;

    for (const child of allChildren) {
      const childObj = child.toObject ? child.toObject() : child;
      const newParent = idMap[childObj.parent_id?.toString()] || newParentId;
      const newChildId = await this.makeAssetCopyByIdWithChildren(
        childObj,
        user_id,
        token,
        account_id,
        newParent,
        idMap,
        newTopLevelId,
        session,
        targetLocationId
      );
      idMap[childObj._id.toString()] = newChildId;
    }

    await processorAPIService.setAssetHealthStatus(
      [{ assetId: newParentId }, ...allChildren.map((c) => ({ assetId: idMap[c._id.toString()] }))],
      account_id,
      user_id,
      token
    );

    return newParentId;
  }

  async cloneAssetsByLocation(oldLocationId: string, newLocationId: string, account_id: any, user_id: any, token: string, session?: any) {
    const topLevelAssets = await AssetModel.find({
      locationId: helperService.validateObjectId(oldLocationId),
      $or: [
        { parent_id: { $exists: false } },
        { parent_id: null },
        { top_level: true }
      ],
      visible: true,
      account_id
    }).session(session);

    for (const asset of topLevelAssets) {
      await this.makeAssetCopyRecursive(String(asset._id), user_id, token, account_id, newLocationId, session);
    }
  }

  async makeAssetCopyByIdWithChildren(sourceAsset: any, user_id: any, token: string, account_id: any, newParentId?: any, idMap?: any, newTopLevelId?: any, session?: any, newLocationId?: any): Promise<any> {
    return await withTransaction(async (innerSession) => {
      const activeSession = session || innerSession;
      await subscriptionLimitService.assertCanCreate(account_id, 'asset', 1, activeSession);
      const { createdAt, updatedAt, _id, id, ...rest } = sourceAsset;
      const cleanAsset = JSON.parse(JSON.stringify(rest));
      delete cleanAsset._id;
      delete cleanAsset.id;
      delete cleanAsset.createdAt;
      delete cleanAsset.updatedAt;
      if (!cleanAsset.asset_name) cleanAsset.asset_name = "Unnamed Asset";
      if (!cleanAsset.account_id) cleanAsset.account_id = account_id;
      const baseName = (sourceAsset.asset_name || "Asset").replace(/\s-\s(Copy|\(\d+\))$/, "");
      const existingCount = await AssetModel.countDocuments({
        parent_id: newParentId || { $exists: false },
        account_id,
        asset_name: { $regex: `^${baseName} - Copy`, $options: "i" },
        visible: true
      }).session(activeSession);
      const newName = existingCount > 0 ? `${baseName} - Copy (${existingCount + 1})` : `${baseName} - Copy`;
      let topLevelRef: any = null;
      if (sourceAsset.top_level) {
        topLevelRef = undefined;
      } else if (newTopLevelId) {
        topLevelRef = newTopLevelId;
      } else {
        topLevelRef = sourceAsset.top_level_asset_id;
      }
      const newAssetData: any = {
        ...cleanAsset,
        asset_name: newName,
        asset_type: sourceAsset.asset_type || "Other",
        createdBy: user_id,
        updatedBy: undefined,
        account_id,
        visible: true,
        parent_id: newParentId ? helperService.validateObjectId(String(newParentId)) : undefined,
        top_level_asset_id: topLevelRef,
        locationId: newLocationId || sourceAsset.locationId
      };
      const newAsset = new AssetModel(newAssetData);
      const savedAsset: any = await newAsset.save({ session: activeSession });
      if (sourceAsset.top_level) {
        savedAsset.top_level_asset_id = savedAsset._id;
        await savedAsset.save({ session: activeSession });
      }
      let userList: any[] = [];
      try {
        const userMappings = await mapUserToAssetService.getDataByAssetId(`${sourceAsset.id || sourceAsset._id}`);
        userList = userMappings.map((doc: any) => doc.userId).filter(Boolean);
      } catch { }
      try {
        const endPointList: any = await processorAPIService.getEndPoints([`${sourceAsset.id || sourceAsset._id}`], token, user_id);
        if (endPointList?.data?.length > 0) {
          for (const item of endPointList.data) {
            const newEndPointPayload = {
              org_id: item.org_id,
              point_name: item.point_name,
              asset_id: savedAsset._id.toString(),
              mount_location: item.mount_location,
              rpm: item.rpm || "",
              bsf: item.bsf || "",
              ftf: item.ftf || "",
              bpfo: item.bpfo || "",
              bpfi: item.bpfi || "",
              bearing_number: item.bearing_number || "",
              parent_asset_id: newParentId || null
            };
            await processorAPIService.createEndPoint(newEndPointPayload, user_id, token);
          }
        }
      } catch (err) {
        console.error("Endpoint copy failed:", err);
      }
      if (userList.length > 0) {
        const mappedData = userList.map((u: any) => ({
          assetId: savedAsset._id,
          userId: u,
          account_id,
          notifications: assetNotificationSettingsFromAlarmType(savedAsset.alarmType)
        }));
        await mapUserToAssetService.createMapUserAssets(mappedData, activeSession);

        if (newLocationId) {
          const locId = helperService.validateObjectId(String(newLocationId));
          const userIds = userList.map(u => helperService.validateObjectId(String(u)));
          for (const uId of userIds) {
            await MapUserAssetLocationModel.updateOne(
              { locationId: locId, userId: uId },
              { $set: { locationId: locId, userId: uId, account_id } },
              { upsert: true, session: activeSession }
            );
          }
        }
      }
      return savedAsset._id;
    }, session);
  };
}

export const assetService = new AssetService();
>>>>>>> origin/master:src/masters/asset/asset.service.ts
