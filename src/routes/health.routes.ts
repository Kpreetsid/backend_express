import { Router, Request, Response, NextFunction } from 'express';
import { isIP } from 'node:net';
import mongoose from 'mongoose';
import { redisConfig } from '@core/config/env.config';
import { isRedisReady } from '@core/cache/redis.client';
import { cacheMetrics } from '@core/cache/cache-generation';
import { auditWriteMetrics } from '@core/messaging/user-log.producer';
import { notificationSocketMetrics } from '@core/socket/socket.server';

const mongoState = () => {
  switch (mongoose.connection.readyState) {
    case 0: return 'disconnected';
    case 1: return 'connected';
    case 2: return 'connecting';
    case 3: return 'disconnecting';
    default: return 'unknown';
  }
};

// Detailed infrastructure status is available only through a trusted local
// reverse proxy or an explicitly configured monitor address.
export const isMonitoringClient = (address: string | undefined, allowlist = process.env.CMMS_MONITOR_IPS || ''): boolean => {
  const ip = String(address || '').replace(/^::ffff:/, '');
  const permitted = allowlist.split(',').map(s => s.trim()).filter(Boolean);
  return isIP(ip) !== 0 && permitted.includes(ip);
};
export const requireMonitoringClient = (req: Request, res: Response, next: NextFunction): void => {
  // req.socket.remoteAddress is the direct peer, not user-controlled X-Forwarded-For.
  if (isMonitoringClient(req.socket.remoteAddress)) return next();
  res.status(404).json({ status: false, message: 'Not found' });
};

export const healthRouter = Router();
export const metricsRouter = Router();

healthRouter.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: Date.now()
  });
});

healthRouter.get('/live', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

healthRouter.get('/startup', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: Date.now()
  });
});

healthRouter.get('/ready', requireMonitoringClient, (_req: Request, res: Response) => {
  const mongodb = mongoState();
  const redis = redisConfig.enabled ? (isRedisReady() ? 'connected' : 'degraded') : 'disabled';
  const ready = mongodb === 'connected';

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'degraded',
    checks: {
      mongodb,
      redis
    },
    timestamp: Date.now()
  });
});

metricsRouter.get('/', requireMonitoringClient, (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.status(200).send([
    '# HELP cmms_process_uptime_seconds Process uptime in seconds.',
    '# TYPE cmms_process_uptime_seconds gauge',
    `cmms_process_uptime_seconds ${process.uptime()}`,
    '# HELP cmms_mongodb_ready MongoDB readiness, 1 when connected.',
    '# TYPE cmms_mongodb_ready gauge',
    `cmms_mongodb_ready ${mongoose.connection.readyState === 1 ? 1 : 0}`,
    '# HELP cmms_redis_ready Redis readiness, 1 when enabled and connected.',
    '# TYPE cmms_redis_ready gauge',
    `cmms_redis_ready ${redisConfig.enabled && isRedisReady() ? 1 : 0}`,
    '# HELP cmms_redis_cache_operations_total Response cache outcomes and Redis operation failures.',
    '# TYPE cmms_redis_cache_operations_total counter',
    ...Object.entries(cacheMetrics).map(([outcome, count]) => `cmms_redis_cache_operations_total{outcome="${outcome}"} ${count}`),
    '# HELP cmms_audit_writes_total Mongo audit writes and write failures.',
    '# TYPE cmms_audit_writes_total counter',
    ...Object.entries(auditWriteMetrics).map(([outcome, count]) => `cmms_audit_writes_total{outcome="${outcome}"} ${count}`),
    '# HELP cmms_notification_socket_connections Active notification Socket.IO connections.',
    '# TYPE cmms_notification_socket_connections gauge',
    `cmms_notification_socket_connections ${notificationSocketMetrics.activeConnections}`,
    '# HELP cmms_notification_socket_transport_connections Active notification connections by transport.',
    '# TYPE cmms_notification_socket_transport_connections gauge',
    `cmms_notification_socket_transport_connections{transport="websocket"} ${notificationSocketMetrics.websocketConnections}`,
    `cmms_notification_socket_transport_connections{transport="polling"} ${notificationSocketMetrics.pollingConnections}`,
    '# HELP cmms_notification_socket_connections_total Notification socket connections accepted since process start.',
    '# TYPE cmms_notification_socket_connections_total counter',
    `cmms_notification_socket_connections_total ${notificationSocketMetrics.totalConnections}`,
    '# HELP cmms_notification_socket_connection_errors_total Notification socket transport errors since process start.',
    '# TYPE cmms_notification_socket_connection_errors_total counter',
    `cmms_notification_socket_connection_errors_total ${notificationSocketMetrics.totalConnectionErrors}`
  ].join('\n'));
});
