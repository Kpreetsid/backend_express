import { mailCredential } from '@core/config/env.config';

export const authMailTransportOptions = () => ({
  host: mailCredential.host,
  port: mailCredential.port,
  secure: mailCredential.secure || mailCredential.port === 465,
  requireTLS: true,
  tls: { rejectUnauthorized: true as const, minVersion: 'TLSv1.2' as const },
  auth: { user: mailCredential.user, pass: mailCredential.pass },
  logger: false,
  debug: false,
  disableFileAccess: true,
  disableUrlAccess: true,
  connectionTimeout: 15_000,
  greetingTimeout: 15_000,
  socketTimeout: 30_000,
});
