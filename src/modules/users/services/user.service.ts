import { emailLoginService } from '../../auth/email-login/email-login.service';
import { UserModel, IUser, UserLoginPayload, USER_ROLES } from "@modules/users/models/user.model";
import { MapUserAssetLocationModel } from "@modules/mappings/models/mapUserLocation.model";
import { LocationModel } from '@modules/locations/models/location.model';
import { Request, Response, NextFunction } from 'express';
import { passwordService } from '@common/utils/bcrypt.helper';
import { rolesService } from './roles.service';
import { helperService } from '@common/utils/helper';
import { MailerService } from "@core/mailer/mailer.service";
import { TokenModel } from '@modules/auth/models/userToken.model';
import { tokenSessionStore } from '@core/auth/token-session-store';
import { validateNewPassword } from '@modules/auth/services/verification-challenge.service';
import { nextPasswordExpiry } from '@modules/auth/services/password-expiry';
import { RoleManager } from "@common/constants/new-user-roles.constant";
import { PlatformControlManager } from "@common/constants/roles.constant";
import { RoleMenuModel } from "@modules/users/models/userRoleMenu.model";
import { buildLocationAccountFilter, buildMappedUserFilter, buildUserAccountFilter, shouldRevokeUserSessionsAfterUpdate } from './user-update-policy';

import { withTransaction } from "@common/utils/transaction.helper";
import { subscriptionLimitService } from "@modules/company/services/subscriptionLimit.service";
import { emitUserPermissionsChanged } from '@core/socket/socket.server';

import { assertStrongPassword } from '../../../common/utils/password-policy.helper';

class UsersService {

  private _mailerService?: MailerService;
  private get mailerService(): MailerService {
    if (!this._mailerService) {
      const { MailerService } = require("@core/mailer/mailer.service");
      this._mailerService = new MailerService();
    }
    return this._mailerService!;
  }

  constructor(mailerService?: MailerService) {
    if (mailerService) {
      this._mailerService = mailerService;
    }
  }

  async getAllUsers(match: any) {
    return await UserModel.find(match).select('-password');
  };

  async updateNewRoleMenu() {
    const userList = await UserModel.find({});
    for (const user of userList) {
      if (user.user_role) {
        const newRoleMenu = await RoleManager.getRoleMenuData(user.user_role);
        await RoleMenuModel.updateOne({ user_id: user._id }, { roleMenu: newRoleMenu });
        console.log(`Updated user role menu for user: ${user._id}, role: ${user.user_role}`);
      } else {
        console.log(`User role not found for user: ${user._id}`);
      }
    }
  }

  async getUserDetails(match: any) {
    return await UserModel.findOne(match).select('+password');
  };

  async verifyUserLogin({ id, companyID, username }: UserLoginPayload) {
    return await UserModel.findOne({
      _id: id,
      account_id: companyID,
      username,
      user_status: 'active',
      isVerified: true
    }).select('-password');
  };

  async userVerified(id: string) {
    return await UserModel.findOneAndUpdate({ _id: id }, { isVerified: true }, { returnDocument: 'after' });
  };

  async getLocationWiseUser(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const user = (req as any).user as IUser;
      const locationParam = String(req.params.id || req.params.locationID || '');
      const locationId = helperService.validateObjectId(locationParam);
      const accountId = user?.account_id;
      if (!accountId) {
        throw Object.assign(new Error('Account context is required'), { status: 403 });
      }

      const location = await LocationModel.findOne(buildLocationAccountFilter(locationId, accountId)).select('_id').lean();
      if (!location) {
        throw Object.assign(new Error('Location not found'), { status: 404 });
      }

      const data = await MapUserAssetLocationModel.find({ locationId }).select('userId -_id').lean();
      const userIDList = data.map((doc: any) => doc.userId);
      const userData = await this.getAllUsers({ ...buildMappedUserFilter(userIDList, accountId), user_status: 'active' });
      if (userData.length === 0) {
        throw Object.assign(new Error('No records found'), { status: 404 });
      }
      return res.status(200).json({ status: true, message: "Data fetched successfully", data: userData });
    } catch (error) {
      next(error);
    }
  };

  async createNewUser(body: IUser, account_id: any, session?: any) {
    await subscriptionLimitService.assertCanCreate(account_id, 'user', 1, session);
    assertStrongPassword(body.password);
    body.password = await passwordService.hashPassword(body.password);

    let userDetails: any;
    try {
      const newUser = new UserModel({ ...body, account_id, passwordExpiredAt: nextPasswordExpiry() });
      userDetails = await newUser.save({ session });
      const roleDetails = await rolesService.createUserRole(body.user_role, userDetails, session);
      const safeUserDetails: any = userDetails.toObject();
      delete safeUserDetails.password;
      return { userDetails: safeUserDetails, roleDetails };
    } catch (error) {
      if (!session && userDetails?._id) {
        await UserModel.deleteOne({ _id: userDetails._id, account_id });
      }
      throw error;
    }
  };

  async revokeAuthorizationSessions(userId: any, accountId: any): Promise<void> {
    await TokenModel.deleteMany({ userId, $or: [
      { principalType: { $in: ['user', 'refresh_token'] } },
      { principalType: { $exists: false } }
    ] });
    await tokenSessionStore.deleteUserSessions(String(accountId), String(userId));
  }

  async updateUserPassword(user_id: any, password: string, account_id: any): Promise<void> {
    validateNewPassword(password);
    const hashedPassword = await passwordService.hashPassword(password);
    const updatedUser = await UserModel.findOneAndUpdate(
      { _id: user_id, account_id, user_status: 'active', visible: { $ne: false } },
      { $set: { password: hashedPassword, passwordExpiredAt: nextPasswordExpiry() } },
      { returnDocument: 'after' }
    );
    if (!updatedUser) throw Object.assign(new Error('User not found'), { status: 404 });
    await TokenModel.deleteMany({ userId: user_id, $or: [
      { principalType: { $in: ['user', 'refresh_token'] } },
      { principalType: { $exists: false } }
    ] });
    await tokenSessionStore.deleteUserSessions(String(account_id), String(user_id));
    try {
      await this.mailerService.sendPasswordChangeConfirmation(updatedUser);
    } catch {
      console.warn('Password updated, but confirmation email delivery failed.');
    }
  };

  async updateUserDetails(id: string, body: Partial<IUser>, accountId: any) {
    if (body.user_role !== undefined) {
      if (typeof body.user_role !== 'string' || !USER_ROLES.includes(body.user_role.trim().toLowerCase())) {
        throw Object.assign(new Error('Invalid user role'), { status: 400 });
      }
      body = { ...body, user_role: body.user_role.trim().toLowerCase() as IUser['user_role'] };
    }
    if (body.user_status === 'inactive' || (body as any).visible === false) await emailLoginService.revokeUser(id, String(accountId), 'system', 'user-disabled');
    const existing = await UserModel.findOne(buildUserAccountFilter(id, accountId)).lean();
    if (!existing) return null;

    const updated = await withTransaction(async (session) => {
      const user = await UserModel.findOneAndUpdate(
        { ...buildUserAccountFilter(id, accountId), user_role: existing.user_role },
        { $set: body },
        { returnDocument: 'after', runValidators: true, session }
      );
      if (!user) throw Object.assign(new Error('User changed. Please retry the update.'), { status: 409 });

      if (body.user_role && body.user_role !== existing.user_role) {
        const roleMenu = await RoleManager.getRoleMenuData(body.user_role);
        const data = await PlatformControlManager.getRoleMenuData(body.user_role);
        try {
          const roleDetails = await RoleMenuModel.findOneAndUpdate(
            { user_id: user._id, account_id: accountId },
            { $set: { roleMenu, data, updatedBy: body.updatedBy } },
            { returnDocument: 'after', session }
          );
          if (!roleDetails) throw Object.assign(new Error('User authorization profile not found'), { status: 409 });
          if (!session) await this.synchronizeRoleMenu(user, accountId, body.updatedBy);
        } catch (error) {
          if (!session) {
            const rollback: any = { ...buildUserAccountFilter(id, accountId), user_role: user.user_role };
            const updatedAt = user.get('updatedAt');
            if (updatedAt) rollback.updatedAt = updatedAt;
            await UserModel.findOneAndUpdate(rollback, { $set: { user_role: existing.user_role } });
            const latest = await UserModel.findOne(buildUserAccountFilter(id, accountId));
            if (latest) await this.synchronizeRoleMenu(latest, accountId, body.updatedBy);
          }
          throw error;
        }
      }
      return user;
    });

    if (updated && shouldRevokeUserSessionsAfterUpdate(existing as any, body as any)) {
      await TokenModel.deleteMany({ userId: id, $or: [
        { principalType: { $in: ['user', 'refresh_token'] } },
        { principalType: { $exists: false } }
      ] });
      await tokenSessionStore.deleteUserSessions(String(accountId), String(id));
    }

    if (updated && body.user_role !== undefined && body.user_role !== existing.user_role) {
      emitUserPermissionsChanged(String(accountId), String(id));
    }

    return updated;
  }

  private async synchronizeRoleMenu(user: IUser, accountId: any, actorId: any): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      await rolesService.resetUserRole(user.user_role, user, actorId || user._id);
      const latest = await UserModel.findOne(buildUserAccountFilter(user._id, accountId));
      if (!latest) throw Object.assign(new Error('User not found'), { status: 404 });
      if (latest.user_role === user.user_role) return;
      user = latest;
    }
    throw Object.assign(new Error('User role changed repeatedly. Please retry the update.'), { status: 409 });
  }

  async removeById(id: string, accountId: any) {
    await emailLoginService.revokeUser(id, String(accountId), 'system', 'user-disabled');
    const removed = await withTransaction(async (session) => {
      const user = await UserModel.findOneAndUpdate(
        buildUserAccountFilter(id, accountId),
        { $set: { visible: false, user_status: 'inactive' } },
        { returnDocument: 'after', session }
      );
      if (!user) return null;
      await MapUserAssetLocationModel.deleteMany({ userId: id }, { session });
      return user;
    });

    if (removed) {
      await TokenModel.deleteMany({ userId: id, $or: [
        { principalType: { $in: ['user', 'refresh_token'] } },
        { principalType: { $exists: false } }
      ] });
      await tokenSessionStore.deleteUserSessions(String(accountId), String(id));
    }
    return removed;
  };
}
export const usersService = new UsersService();
