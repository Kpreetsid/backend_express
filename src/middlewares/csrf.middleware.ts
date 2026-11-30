import { NextFunction, Request, Response } from 'express';
import { cookieAuth, refreshToken } from '../configDB';
import { getAccessTokenFromCookies, LEGACY_ACCESS_COOKIE_NAME, matchesCsrfCredential, readCsrfClaims } from '../user/authentication/authCookie.service';
import { matchesLegacyRefreshSession } from '../user/authentication/refreshToken.service';
import { cookieService } from '../utils/cookie';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const EXCLUDED_PATHS = new Set([
  '/users/login', 
  '/users/create_external_token',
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

const refreshPaths = new Set(['/auth/refresh', '/users/refresh']);

const matchesPath = (req: Request, paths: Set<string>): boolean => {
  // Match Express's case-insensitive path and optional trailing slash, never queries.
  const path = (req.originalUrl || req.path || '').split('?')[0].toLowerCase().replace(/\/$/, '');
  const base = (process.env.API_BASE_PATH || '/cmms_express').toLowerCase();
  const mounts = ['/api/v1', '/api', base + '/api/v1', base + '/api'];
  return mounts.some(mount => path.startsWith(mount + '/') && paths.has(path.slice(mount.length)));
};

const isCookieAuthenticatedRequest = (req: Request): boolean => {
  return cookieService.has(req, [cookieAuth.accessCookieName, LEGACY_ACCESS_COOKIE_NAME, refreshToken.cookieName]);
};

export const csrfProtection = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  if (SAFE_METHODS.has(req.method.toUpperCase()) || matchesPath(req, EXCLUDED_PATHS) || !isCookieAuthenticatedRequest(req)) {
    next();
    return;
  }

  const cookieToken = cookieService.get(req, cookieAuth.csrfCookieName);
  const headerToken = String(req.get('X-CMMS-CSRF') || '');

  const refreshing = matchesPath(req, refreshPaths);
  const credential = refreshing
    ? cookieService.get(req, refreshToken.cookieName) || String(req.body?.refreshToken || req.headers['x-cmms-refresh-token'] || '')
    : req.headers.authorization?.split(' ')[1] || getAccessTokenFromCookies(req);
  if (!credential && !refreshing) {
    next(Object.assign(new Error('Access session expired'), { status: 401 }));
    return;
  }
  const claims = cookieToken && cookieToken === headerToken ? readCsrfClaims(cookieToken) : null;
  const legacyRefresh = refreshing && claims && claims.access === undefined && claims.refresh === undefined;
  const valid = claims && (legacyRefresh
    ? await matchesLegacyRefreshSession(credential, claims.sid)
    : matchesCsrfCredential(claims, refreshing ? 'refresh' : 'access', credential));
  if (!valid) {
    next(Object.assign(new Error('Invalid CSRF token'), { status: 403, name: 'ForbiddenError' }));
    return;
  }

  next();
};
