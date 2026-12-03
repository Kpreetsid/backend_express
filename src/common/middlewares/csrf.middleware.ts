import { NextFunction, Request, Response } from 'express';
import { cookieAuth, refreshToken } from '@core/config/env.config';
import { LEGACY_ACCESS_COOKIE_NAME, verifyCsrfToken } from '@core/auth/auth-cookie.service';
import { cookieService } from '@common/utils/cookie.helper';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const EXCLUDED_PATHS = new Set([
  '/users/login',
  '/users/authenticate',
  '/users/two-step/verify',
  '/users/two-step/resend',
  '/users/external_auth',
  '/users/email-login/inspect',
  '/users/email-login/exchange',
  '/users/updatepassword',
  '/registration',
  '/registration/sendemail',
  '/registration/verifyotp',
  '/reset-password/send-verification-email',
  '/reset-password/verify-otp',
  '/reset-password/change-password'
]);

/**
 * Exempt only exact known routes, not arbitrary URLs whose query parameters
 * or suffixes contain a public endpoint name.
 */
export const isCsrfExemptRequestPath = (rawPath: string): boolean => {
  const path = String(rawPath || '').split('?')[0].replace(/\/$/, '').toLowerCase();
  const base = (process.env.API_BASE_PATH || '/cmms_express').toLowerCase();
  const mounts = ['/api/v1', '/api', base + '/api/v1', base + '/api'];
  return mounts.some(mount => path.startsWith(mount + '/') && EXCLUDED_PATHS.has(path.slice(mount.length)));
};
const isExcludedPath = (req: Request): boolean =>
  isCsrfExemptRequestPath(req.originalUrl || req.path || '');

const isCookieAuthenticatedRequest = (req: Request): boolean => {
  return cookieService.has(req, [cookieAuth.accessCookieName, LEGACY_ACCESS_COOKIE_NAME, refreshToken.cookieName]);
};

export const csrfProtection = (req: Request, res: Response, next: NextFunction): void => {
  if (SAFE_METHODS.has(req.method.toUpperCase()) || isExcludedPath(req) || !isCookieAuthenticatedRequest(req)) {
    next();
    return;
  }

  const cookieToken = cookieService.get(req, cookieAuth.csrfCookieName);
  const headerToken = String(req.get('X-CMMS-CSRF') || '');

  if (!cookieToken || !headerToken || cookieToken !== headerToken || !verifyCsrfToken(cookieToken)) {
    res.status(403).json({
      success: false,
      message: 'Invalid or missing CSRF token'
    });
    return;
  }

  next();
};
