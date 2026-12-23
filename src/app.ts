import express, { Express, Request, Response, NextFunction, ErrorRequestHandler, Router } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimiter } from './middlewares/rateLimits';
import { isAuthenticated } from './_config/auth';
import routerIndex from './nonAuthRoutes';
import workRoutes from './work/work.routes';
import uploadRoutes from './upload/upload.routes';
import reportsRoutes from './reports/reports.routes';
import transactionRoutes from './transaction/transaction.routes';
import masterRoutes from './masters/master.routes';
import notificationRoutes from './notification/notification.routes';
import { logger, errorMiddleware } from './middlewares';
import { healthRouter, metricsRouter } from './routes/health.routes';
import { accountPermissionEventRoutes } from './routes/accountPermissionEvent.routes';
import { supportLoginRoutes } from './user/support-login/support-login.routes';
import { requestContextMiddleware } from './middlewares/requestContext';
import { mongoSanitizeMiddleware } from './middlewares/mongoSanitize';
import { cryptoRouter } from './routes/crypto.routes';
import { corsOptions } from './_config/cors';
import { payloadCryptoRequestMiddleware, payloadCryptoResponseMiddleware } from './middlewares/payloadCrypto.middleware';
import { csrfProtection } from './middlewares/csrf.middleware';
import { authenticatedStatic } from './middlewares/authenticatedStatic';
import { opcuaRoutes } from './routes/opcua.routes';
import { knowledgeBaseRoutes } from './knowledge-base/knowledge-base.routes';

const app: Express = express();
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
  hsts: false,
  xContentTypeOptions: false,
  referrerPolicy: false,
  crossOriginOpenerPolicy: false,
  xFrameOptions: false,
  crossOriginResourcePolicy: false
}));
app.use(requestContextMiddleware());
app.use(cors({ ...corsOptions, exposedHeaders: ['X-CMMS-Payload-Encrypted', 'X-CMMS-Crypto-Key-Id', 'X-CMMS-Crypto-Timestamp', 'X-CMMS-Crypto-Nonce', 'X-CMMS-Account-Encrypt-Payload', 'X-CMMS-Account-Encrypt-Response', 'X-Account-Permission-Version', 'ETag', 'Retry-After', 'Idempotency-Replayed'] }));
app.use(cookieParser());
app.use(csrfProtection);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '5mb' }));
app.use(express.urlencoded({ limit: process.env.URLENCODED_BODY_LIMIT || '5mb', extended: true }));
app.use(payloadCryptoResponseMiddleware());
app.use(payloadCryptoRequestMiddleware);
app.use(mongoSanitizeMiddleware());
app.use(logger.logMiddleware());
app.use(rateLimiter.globalLimiter);
app.use(compression({
  level: 6,
  threshold: 1024,
  filter: (req: Request, res: Response) => {
    return !req.headers['x-no-compression'];
  }
}));
const uploadDirs = [
  'assets',
  'asset_report',
  'endpointImages',
  'floor_map',
  'locations',
  'logo',
  'mailers',
  'observations',
  'posts',
  'user_profile_img',
  'WO_docs',
  'work_request',
  'work_order'
];

app.use('/', authenticatedStatic(path.join(__dirname, '../uploadFiles'), {
  excludedTopLevelDirectories: ['knowledge_base']
}));
uploadDirs.forEach((dir) => {
  const dirPath = path.join(__dirname, '../uploadFiles', dir);
  app.use('/', authenticatedStatic(dirPath));
  app.use(`/${dir}`, authenticatedStatic(dirPath));
  const apiBasePath = process.env.API_BASE_PATH || '/cmms_express';
  app.use(`${apiBasePath}/${dir}`, authenticatedStatic(dirPath));
});

app.get('/', (req: Request, res: Response) => {
  res.status(200).json({ status: true, message: 'Welcome to CMMS ExpressJS API' });
});

app.use('/health', healthRouter);
app.use('/metrics', metricsRouter);

const apiRouter: Router = Router();
apiRouter.use('/crypto', cryptoRouter);
apiRouter.use('/internal/account-permissions', accountPermissionEventRoutes());
apiRouter.use('/internal/support-login-tokens', supportLoginRoutes());
apiRouter.use('/', routerIndex());
apiRouter.use('/upload', isAuthenticated, uploadRoutes());
apiRouter.use('/master', isAuthenticated, masterRoutes());
apiRouter.use('/opcua', isAuthenticated, opcuaRoutes());
apiRouter.use('/work', isAuthenticated, workRoutes());
apiRouter.use('/reports', isAuthenticated, reportsRoutes());
apiRouter.use('/map', isAuthenticated, transactionRoutes());
apiRouter.use('/notifications', isAuthenticated, notificationRoutes);
apiRouter.use('/knowledge-base', isAuthenticated, knowledgeBaseRoutes());

const apiBasePath = process.env.API_BASE_PATH || '/cmms_express';
app.use(['/api/v1', '/api', `${apiBasePath}/api/v1`, `${apiBasePath}/api`], apiRouter);

app.use((req: Request, res: Response, next: NextFunction) => {
  const err = new Error('Requested resource not found.');
  (err as any).status = 404;
  next(err);
});

app.use(errorMiddleware as ErrorRequestHandler);

export default app;


