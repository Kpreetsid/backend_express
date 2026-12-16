import { controllerCache } from '../../../core/cache/controller-cache.service';
import { Request, Response, NextFunction } from 'express';
import { mapUserToAssetService } from '../services/userAsset.service';
import { get } from 'lodash';
<<<<<<< HEAD:src/modules/mappings/controllers/userAsset.controller.ts
import { IUser } from '../../users/models/user.model';
import { helperService } from '../../../common/utils/helper';
import { AssetModel } from '../../assets/models/asset.model';
import { UserModel } from '../../users/models/user.model';
=======
import { IUser } from '../../models/user.model';
import { helperService } from '../../utils/helper';
import { AssetModel } from '../../models/asset.model';
import { emailNotificationsFromLegacyFlags } from './notifications';
import { patchUserNotifications } from '../userNotifications/userNotifications.service';
>>>>>>> origin/master:src/transaction/mapUserAsset/userAsset.controller.ts

class MapUserAssetController {
  constructor() {
    this.getUserAssets = this.getUserAssets.bind(this);
    this.setUserAssets = this.setUserAssets.bind(this);
    this.updateUserAssets = this.updateUserAssets.bind(this);
    this.updateSendMailFlag = this.updateSendMailFlag.bind(this);
  }

  async getUserAssets(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const { account_id, _id: user_id, user_role: userRole } = get(req, "user", {}) as IUser;
      const { userId, assetId, populate, includeHierarchy } = req.query;
      const hierarchyRequested = includeHierarchy === 'true';
      if (hierarchyRequested && (populate !== 'assetId' || !account_id)) {
        throw Object.assign(new Error('Asset hierarchy requires assetId population and an authenticated account'), { status: 400 });
      }
      const match: any = { assetId: { $exists: true } };
      if (userId) {
        match.userId = helperService.validateObjectId(String(userId));
      }
      const role = String(userRole || '').trim().toLowerCase();
      if (['admin', 'super_admin', 'manager'].includes(role)) {
        if (userId) {
          const targetUser = await UserModel.exists({
            _id: helperService.validateObjectId(String(userId)),
            account_id
          });
          if (!targetUser) {
            throw Object.assign(new Error('User not found in this account'), { status: 404 });
          }
        }
        const assetMatch: any = { account_id, visible: true };
        if (assetId) {
          const ids = helperService.validateObjectIds(String(assetId));
          assetMatch._id = { $in: ids };
        }
        const assetIds = await AssetModel.find(assetMatch).distinct('_id');
        if (!assetIds || assetIds.length === 0) {
          return res.status(200).json({ status: true, message: "User asset mappings fetched successfully", data: [] });
        }
        match.assetId = { $in: assetIds };
      } else {
        match.userId = user_id;
        if (assetId) {
          const ids = helperService.validateObjectIds(String(assetId));
          match.assetId = { $in: ids };
        }
      }
      const data = await mapUserToAssetService.userAssets(match, populate, hierarchyRequested ? account_id : undefined);
      return res.status(200).json({ status: true, message: "User asset mappings fetched successfully", data: data || [] });
    } catch (error) {
      next(error);
    }
  };

  async setUserAssets(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const { account_id } = get(req, "user", {}) as IUser;
      const body = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
      const validatedBody = body.filter((doc: any) => doc.assetId && doc.userId).map((doc: any) => ({
        assetId: helperService.validateObjectId(String(doc.assetId)),
        userId: helperService.validateObjectId(String(doc.userId)),
        account_id
      }));
      if (validatedBody.length === 0) {
        throw Object.assign(new Error('Invalid data'), { status: 400 });
      }
      const uniqueMappings = [...new Map(validatedBody.map(mapping => [
        `${mapping.assetId}:${mapping.userId}`,
        mapping
      ])).values()];
      await mapUserToAssetService.assertMappingsBelongToAccount(uniqueMappings, account_id);
      await mapUserToAssetService.createMapUserAssets(uniqueMappings);
      res.status(201).json({ message: 'User assets mapped successfully' });
    } catch (error) {
      next(error);
    }
  };

  async updateUserAssets(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const { account_id } = get(req, "user", {}) as IUser;
      const { params: { assetId }, body } = req;
      if (!assetId || !body || (Array.isArray(body) && body.length === 0) || (!Array.isArray(body) && Object.keys(body).length === 0)) {
        throw Object.assign(new Error('Bad request'), { status: 400 });
      }
      const validatedAssetId = helperService.validateObjectId(String(assetId));
      const validatedUserIds = body.userIdList.length
        ? helperService.validateObjectIds(body.userIdList)
        : [];
      await mapUserToAssetService.assertAssetAndUsersBelongToAccount(validatedAssetId, validatedUserIds, account_id);
      await mapUserToAssetService.updateUserMapping(String(validatedAssetId), validatedUserIds);
      res.status(201).json({ status: true, message: 'User asset mappings updated successfully' });
    } catch (error) {
      next(error);
    }
  }

  async updateSendMailFlag(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
<<<<<<< HEAD:src/modules/mappings/controllers/userAsset.controller.ts
      const user = get(req, "user", {}) as IUser;
      const userRole = String(user?.user_role || '').trim().toLowerCase();
      if (!user?._id || !['admin', 'super_admin', 'manager'].includes(userRole)) {
        throw Object.assign(new Error('Account administrator access is required'), { status: 403 });
      }
      const body = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
      const validatedBody = body.map((item: any) => ({
        _id: helperService.validateObjectId(String(item._id)),
        alert: item.alert,
        danger: item.danger,
        critical: item.critical,
        sendMail: item.alert || item.danger || item.critical
      }));
      await mapUserToAssetService.updateMappedUserFlags(validatedBody, user.account_id);
=======
      const { account_id } = get(req, 'user', {}) as IUser;
      const body = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
      if (!account_id) {
        throw Object.assign(new Error('Authentication is required to update asset notifications'), { status: 401 });
      }
      if (!body.length) {
        throw Object.assign(new Error('Provide asset notification updates'), { status: 400 });
      }
      for (const item of body) {
        if (!item || typeof item.sendMail !== 'boolean'
          || typeof item.alert !== 'boolean' || typeof item.danger !== 'boolean'
          || typeof item.critical !== 'boolean') {
          throw Object.assign(new Error('Each item must include sendMail and all email severity values as booleans'), { status: 400 });
        }
        await patchUserNotifications(String(account_id), String(item._id), {
          notifications: { email: emailNotificationsFromLegacyFlags(item) }
        });
      }
>>>>>>> origin/master:src/transaction/mapUserAsset/userAsset.controller.ts
      return res.status(200).json({ status: true, message: 'Asset mail notification settings updated successfully' });
    } catch (error) {
      next(error);
    }
  };
}

export const userAssetController = controllerCache.withCache(new MapUserAssetController(), { namespace: 'mappings', ttlSeconds: 120, tags: ['mappings', 'assets', 'locations', 'work-orders', 'users'] });
