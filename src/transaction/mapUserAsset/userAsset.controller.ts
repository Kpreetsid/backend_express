import { controllerCache } from '../../_cache/controllerCache.service';
import { Request, Response, NextFunction } from 'express';
import { mapUserToAssetService } from './userAsset.service';
import { get } from 'lodash';
import { IUser } from '../../models/user.model';
import { helperService } from '../../utils/helper';
import { AssetModel } from '../../models/asset.model';
import { emailNotificationsFromLegacyFlags } from './notifications';
import { patchUserNotifications } from '../userNotifications/userNotifications.service';

class MapUserAssetController {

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
      if (userRole === 'admin') {
        const assetMatch: any = { account_id, visible: true };
        if (assetId) {
          const ids = helperService.validateObjectIds(String(assetId));
          assetMatch._id = { $in: ids };
        }
        const assetIds = await AssetModel.find(assetMatch).distinct('_id');
        if (!assetIds || assetIds.length === 0) {
          throw Object.assign(new Error('No assets found'), { status: 404 });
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
      if (!data || data.length === 0) {
        throw Object.assign(new Error('User asset mapping not found'), { status: 404 });
      }
      res.status(200).json({ status: true, message: "User asset mappings fetched successfully", data });
    } catch (error) {
      next(error);
    }
  };

  async setUserAssets(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const body = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
      const validatedBody = body.filter((doc: any) => doc.assetId && doc.userId).map((doc: any) => ({
        assetId: helperService.validateObjectId(String(doc.assetId)),
        userId: helperService.validateObjectId(String(doc.userId))
      }));
      if (validatedBody.length === 0) {
        throw Object.assign(new Error('Invalid data'), { status: 400 });
      }
      await mapUserToAssetService.createMapUserAssets(validatedBody);
      res.status(201).json({ message: 'User assets mapped successfully' });
    } catch (error) {
      next(error);
    }
  };

  async updateUserAssets(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const { params: { assetId }, body } = req;
      if (!assetId || !body || (Array.isArray(body) && body.length === 0) || (!Array.isArray(body) && Object.keys(body).length === 0)) {
        throw Object.assign(new Error('Bad request'), { status: 400 });
      }
      const validatedAssetId = helperService.validateObjectId(String(assetId));
      const validatedUserIds = helperService.validateObjectIds(body.userIdList.join(','));
      await mapUserToAssetService.updateUserMapping(String(validatedAssetId), validatedUserIds);
      res.status(201).json({ status: true, message: 'User asset mappings updated successfully' });
    } catch (error) {
      next(error);
    }
  }

  async updateNotifications(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const body = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
      if (!body.length) {
        throw Object.assign(new Error('Provide a nonempty notification update array'), { status: 400 });
      }
      const { account_id } = get(req, "user", {}) as IUser;
      for (const item of body) {
        if (!item || typeof item !== 'object') {
          throw Object.assign(new Error('Each notification update must be an object'), { status: 400 });
        }
        const mappingId = helperService.validateObjectId(String(item._id));
        const notifications = Object.prototype.hasOwnProperty.call(item, 'notifications')
          ? item.notifications
          : (() => {
              if (typeof item.sendMail !== 'boolean' ||
                  typeof item.alert !== 'boolean' ||
                  typeof item.danger !== 'boolean' ||
                  typeof item.critical !== 'boolean') {
                throw Object.assign(new Error('Each item must provide notifications or legacy boolean flags'), { status: 400 });
              }
              return { email: emailNotificationsFromLegacyFlags(item) };
            })();
        await patchUserNotifications(String(account_id), String(mappingId), { notifications });
      }
      return res.status(200).json({ status: true, message: 'Asset notification preferences updated successfully' });
    } catch (error) {
      next(error);
    }
  };
}

export const userAssetController = controllerCache.withCache(new MapUserAssetController(), { namespace: 'mappings', ttlSeconds: 120, tags: ['mappings', 'assets', 'locations', 'work-orders', 'users'] });
