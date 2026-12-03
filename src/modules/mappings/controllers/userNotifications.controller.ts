import { NextFunction, Request, Response } from 'express';
import {
  getUserNotifications,
  patchUserNotifications,
  updateUserNotificationsByUser
} from '../services/userNotifications.service';
import { failure, record, validId } from '../validators/userNotifications.validator';

export class UserNotificationsController {
  async getUserNotifications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const accountId = String((req as any).user.account_id);
      const result = await getUserNotifications(accountId, req.query.userId);
      res.status(200).json({ status: true, ...result });
    } catch (error) {
      next(error);
    }
  }

  async patchUserNotifications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const accountId = String((req as any).user.account_id);
      const body: unknown = req.body;
      // Older callers put the user ID in this route when issuing a bulk update.
      // A payload containing only notifications still targets one mapping.
      if (record(body) && (Object.hasOwn(body, 'mappings') || Object.hasOwn(body, 'userId'))) {
        const userId = validId(req.params.mappingId, 'userId').toLowerCase();
        if (Object.hasOwn(body, 'userId') && validId(body.userId, 'userId').toLowerCase() !== userId) {
          throw failure('The userId must match the URL', 400);
        }
        if (Object.hasOwn(body, 'mappings') && !Array.isArray(body.mappings)) {
          throw failure('mappings must be an array', 400);
        }
        const result = await updateUserNotificationsByUser(accountId, Array.isArray(body.mappings)
          ? { userId, mappings: body.mappings }
          : { userId, notifications: body.notifications });
        res.status(200).json(result);
        return;
      }
      const data = await patchUserNotifications(accountId, req.params.mappingId, body);
      res.status(200).json({ status: true, data });
    } catch (error) {
      next(error);
    }
  }

  async updateUserNotificationsByUser(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const accountId = String((req as any).user.account_id);
      const result = await updateUserNotificationsByUser(accountId, req.body);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
}

export const userNotificationsController = new UserNotificationsController();
