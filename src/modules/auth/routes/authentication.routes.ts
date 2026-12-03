import { verifyTwoStepAuthentication, resendTwoStepAuthentication } from '../two-step/two-step.controller';
import express from 'express';
import { authentication, authenticationToken, externalToken, authenticationByToken, resetPassword, userLogOut, refreshAccessToken, getMe, authorizeFeature } from '@modules/auth/controllers/authentication.controller';
import { isAuthenticated, isLogOutAuthenticated } from '@core/auth/auth.middleware';
import { rateLimiter } from '@common/middlewares/rate-limit.middleware';
import { requireSupportLoginService } from '@core/auth/support-login.middleware';

export default (router: express.Router) => {
    const userRouter = express.Router();
    userRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
    userRouter.post('/two-step/verify', rateLimiter.twoStepVerifyLimiter, verifyTwoStepAuthentication);
    userRouter.post('/two-step/resend', rateLimiter.twoStepSendLimiter, resendTwoStepAuthentication);
    userRouter.post('/login', rateLimiter.authLimiter, authentication);
    userRouter.post('/authenticate', rateLimiter.authLimiter, authenticationToken);
    const supportGrantHandlers: express.RequestHandler[] = [
        (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); },
        rateLimiter.authLimiter,
        requireSupportLoginService,
        externalToken
    ];
    userRouter.post('/create_external_token', ...supportGrantHandlers);
    router.post('/internal/support-login-tokens', ...supportGrantHandlers);
    userRouter.post('/external_auth', rateLimiter.authLimiter, authenticationByToken);
    userRouter.post('/refresh', rateLimiter.authLimiter, refreshAccessToken);
    userRouter.post('/updatePassword', rateLimiter.passwordResetValidateLimiter, resetPassword);
    userRouter.post('/logout', isLogOutAuthenticated, userLogOut);
    userRouter.get('/me', isAuthenticated, getMe);
    userRouter.post('/authorize-feature', isAuthenticated, authorizeFeature);
    router.post('/auth/refresh', rateLimiter.authLimiter, refreshAccessToken);
    router.use('/users', userRouter);
}
