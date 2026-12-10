import { emailLoginService } from '../../user/email-login/email-login.service';
import { UserModel, IUser, UserLoginPayload, USER_ROLES } from "../../models/user.model";
import { MapUserAssetLocationModel } from "../../models/mapUserLocation.model";
import { Request, Response, NextFunction } from 'express';
import { passwordService } from '../../utils/bcrypt';
import { rolesService } from './role/roles.service';
import { helperService } from '../../utils/helper';
import { MailerService } from "../../_config/mailer";
import { TokenModel } from '../../models/userToken.model';
import { tokenSessionStore } from '../../_cache/session/tokenSessionStore';
import { validateNewPassword } from '../../user/verification/verification-challenge.service';
import { nextPasswordExpiry } from '../../user/authentication/password-expiry';
import { RoleManager } from "../../_role/newUserRoles";
import { RoleMenuModel } from "../../models/userRoleMenu.model";

import { withTransaction } from "../../utils/transaction.helper";
import { subscriptionLimitService } from "../company/subscriptionLimit.service";

class UsersService {

  private _mailerService?: MailerService;
  private get mailerService(): MailerService {
    if (!this._mailerService) {
      const { MailerService } = require("../../_config/mailer");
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
    return await UserModel.findOne({ _id: id, account_id: companyID, username: username }).select('-password');
  };

  async userVerified(id: string) {
    return await UserModel.findOneAndUpdate({ _id: id }, { isVerified: true }, { returnDocument: 'after' });
  };

  async getLocationWiseUser(req: Request, res: Response, next: NextFunction): Promise<any> {
    try {
      const { params: { locationID } } = req;
      const locationId = helperService.validateObjectId(locationID);
      const data = await MapUserAssetLocationModel.find({ locationId: locationId }).select('userId -_id');
      const userIDList = data.map((doc: any) => doc.userId);
      const userData = await this.getAllUsers({ _id: { $in: userIDList } });
      if (userData.length === 0) {
        throw Object.assign(new Error('No records found'), { status: 404 });
      }
      return res.status(200).json({ status: true, message: "Data fetched successfully", data: userData });;
    } catch (error) {
      next(error);
    }
  };

  async createNewUser(body: IUser, account_id: any, session?: any) {
    await subscriptionLimitService.assertCanCreate(account_id, 'user', 1, session);
    body.password = await passwordService.hashPassword(body.password);
    
    // Use the provided session (or explicitly use the fallback if session is undefined but provided in arguments)
    const newUser = new UserModel({ ...body, account_id, passwordExpiredAt: nextPasswordExpiry() });
    const userDetails = await newUser.save({ session });
    const roleDetails = await rolesService.createUserRole(body.user_role, userDetails, session);
    return { userDetails, roleDetails };
  };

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

  async updateUserDetails(id: string, body: IUser) {
    const requestedRole = body.user_role;
    if (requestedRole !== undefined) {
      if (typeof requestedRole !== 'string' || !USER_ROLES.includes(requestedRole.trim().toLowerCase())) {
        throw Object.assign(new Error('Invalid user role'), { status: 400 });
      }
      body = { ...body, user_role: requestedRole.trim().toLowerCase() } as IUser;
    }
    if (body.user_status === 'inactive' || (body as any).visible === false) {
      const current = await UserModel.findById(id);
      if (current) await emailLoginService.revokeUser(String(id), String(current.account_id), 'system', 'user-disabled');
    }
    if (requestedRole === undefined) {
      return await UserModel.findByIdAndUpdate(id, body, { returnDocument: 'after' });
    }
    return await withTransaction(async session => {
      const current = await UserModel.findOne({ _id: id }, null, { session });
      if (!current) return null;
      if (body.account_id && String(body.account_id) !== String(current.account_id)) {
        throw Object.assign(new Error('Cannot change user account'), { status: 400 });
      }
      const roleChanged = current.user_role !== body.user_role;
      if (roleChanged && !session) {
        // Two documents must change together. The standalone fallback cannot
        // safely serialize concurrent promotions and demotions across instances.
        throw Object.assign(new Error('Changing user roles requires MongoDB transaction support. Configure a replica set and retry.'), { status: 503 });
      }
      // Reject a concurrent role change rather than resetting permissions for a stale role.
      const updated = await UserModel.findOneAndUpdate(
        { _id: id, account_id: current.account_id, user_role: current.user_role },
        body, { returnDocument: 'after', session }
      );
      if (!updated) throw Object.assign(new Error('User changed. Please retry the update.'), { status: 409 });
      if (roleChanged) {
        await rolesService.resetUserRole(updated, session);
      }
      return updated;
    });
  }

  async removeById(id: string) {
    const current = await UserModel.findById(id);
    if (current) await emailLoginService.revokeUser(id, String(current.account_id), 'system', 'user-disabled');
    return await withTransaction(async (session) => {
      await MapUserAssetLocationModel.deleteMany({ userId: id }, { session });
      return await UserModel.findByIdAndUpdate(id, { visible: false, user_status: 'inactive' }, { returnDocument: 'after', session });
    });
  };
}

export const usersService = new UsersService();
