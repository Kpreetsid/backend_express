import { RoleMenuModel, IUserRoleMenu } from "../../../models/userRoleMenu.model";
import { IUser } from "../../../models/user.model";
import { PlatformControlManager } from "../../../_role/userRoles";
import { RoleManager } from "../../../_role/newUserRoles";
import { helperService } from "../../../utils/helper";

class RolesService {
  async getRoles(match: any): Promise<any> {
    return await RoleMenuModel.find(match);
  }

  async verifyUserRole(id: string, companyID: string) {
    try {
      const userId = helperService.validateObjectId(id);
      const companyId = helperService.validateObjectId(companyID);
      const userRole: IUserRoleMenu | null = await RoleMenuModel.findOne({ user_id: userId, account_id: companyId });
      if (!userRole) {
        return null;
      }
      return userRole;
    } catch (error) {
      return null;
    }
  }

  async insertRole(body: any, account_id: any, user_id: any): Promise<any> {
    const newUserRoleMenu: IUserRoleMenu = new RoleMenuModel({ ...body, account_id, user_id, createdBy: user_id });
    return await newUserRoleMenu.save();
  }

  async createUserRole(userRole: any, userData: IUser, session?: any) {
    try {
      var platformControl = await PlatformControlManager.getRoleMenuData(userRole);
      var newRoleMenu = await RoleManager.getRoleMenuData(userRole);
      const newUserRoleMenu: IUserRoleMenu = new RoleMenuModel({
        account_id: userData.account_id,
        user_id: userData._id,
        data: platformControl,
        roleMenu: newRoleMenu,
        createdBy: userData._id
      });
      return await newUserRoleMenu.save({ session });
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  async updateById(id: any, body: any, user_id: any): Promise<any> {
    return await RoleMenuModel.findByIdAndUpdate(id, { ...body, updatedBy: user_id }, { returnDocument: 'after' });
  }

  async resetUserRole(userData: IUser, session?: any): Promise<void> {
    const data = await PlatformControlManager.getRoleMenuData(userData.user_role);
    const roleMenu = await RoleManager.getRoleMenuData(userData.user_role);
    // Replace both maps: merging would retain grants from the previous role.
    await RoleMenuModel.updateOne(
      { user_id: userData._id, account_id: userData.account_id },
      {
        $set: { data, roleMenu, updatedBy: userData.updatedBy || userData._id },
        $setOnInsert: { createdBy: userData._id }
      },
      { upsert: true, runValidators: true, session }
    );
  }

  async removeById(id: any, user_id: any): Promise<any> {
    return await RoleMenuModel.findByIdAndUpdate(id, { updatedBy: user_id, visible: false }, { returnDocument: 'after' });
  }
}

export const rolesService = new RolesService();