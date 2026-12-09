import { assertPasswordNotExpired } from '../services/password-expiry';
import { Request, Response, NextFunction } from 'express';
import { IUser, UserModel } from '@modules/users/models/user.model';
import { mapUserToLocationService } from '@modules/mappings/services/userLocation.service';
import { completePasswordLogin, completePasswordAuthenticate } from '../services/authentication.service';
import { twoStepService } from './two-step.service';

type PasswordResponseMode = 'login' | 'authenticate';

async function validateTwoStepLoginEligibility(user: IUser, responseMode: PasswordResponseMode): Promise<void> {
  assertPasswordNotExpired(user);
  if (responseMode === 'login') {
    if (!user.isVerified) throw Object.assign(new Error('Unverified user'), { status: 403 });
    const firstUser = await UserModel.findOne({ account_id: user.account_id, isFirstUser: true, user_status: 'active' });
    if (!firstUser) throw Object.assign(new Error('Your account has been locked. Please contact support team.'), { status: 401 });
  }
  const restricted = responseMode === 'authenticate' ? user.user_role !== 'admin'
    : ['manager', 'employee', 'customer', 'user'].includes(user.user_role);
  if (restricted) {
    const locations = await mapUserToLocationService.getLocationsMappedData(user._id);
    if (!locations?.length) throw Object.assign(new Error('User does not have any location'), { status: 401 });
  }
}

export const verifyTwoStepAuthentication = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    res.setHeader?.('Cache-Control', 'no-store');
    const { user, responseMode, sessionStartedAt } = await twoStepService.consume(req.body?.challengeToken, req.body?.code);
    await validateTwoStepLoginEligibility(user, responseMode);
    return responseMode === 'login'
      ? await completePasswordLogin(req, res, user, sessionStartedAt)
      : await completePasswordAuthenticate(req, res, user, sessionStartedAt);
  } catch (error) { return next(error); }
};

export const resendTwoStepAuthentication = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    res.setHeader?.('Cache-Control', 'no-store');
    const data = await twoStepService.resend(req.body?.challengeToken);
    return res.status(202).json({ status: true, message: 'Email verification required', data });
  } catch (error) { return next(error); }
};
