import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

export const environment = {
  type: process.env.NODE_ENV
};

const envBoolean = (value: string | undefined, defaultValue: boolean): boolean => {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }

  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'enabled', 'on'].includes(normalized)) {
    return true;
  }
  if (['false', '0', 'no', 'disabled', 'off'].includes(normalized)) {
    return false;
  }

  return defaultValue;
};

const envString = (value: string | undefined, defaultValue: string): string => {
  const normalized = String(value || '').trim();
  if (!normalized || normalized.startsWith('||') || normalized.includes('process.env') || normalized.includes(' as ')) {
    return defaultValue;
  }
  return normalized;
};

const envCookieName = (value: string | undefined, defaultValue: string): string => {
  const normalized = envString(value, defaultValue);
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(normalized) ? normalized : defaultValue;
};

const envSameSite = (value: string | undefined, defaultValue: 'lax' | 'strict' | 'none'): 'lax' | 'strict' | 'none' => {
  const normalized = envString(value, defaultValue).toLowerCase();
  return ['lax', 'strict', 'none'].includes(normalized) ? normalized as 'lax' | 'strict' | 'none' : defaultValue;
};

const envNumber = (value: string | undefined, defaultValue: number): number => {
  const parsed = Number.parseInt(String(value || ''), 10);
  return Number.isFinite(parsed) ? parsed : defaultValue;
};

export const database = {
  host: envString(process.env.DB_HOST, 'localhost'),
  port: envNumber(process.env.DB_PORT, 27017),
  userName: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  databaseName: envString(process.env.DB_NAME, 'cmms'),
  authSource: process.env.DB_AUTH_SOURCE || 'admin',
  maxPoolSize: envNumber(process.env.DB_MAX_POOL_SIZE, 100),
  minPoolSize: envNumber(process.env.DB_MIN_POOL_SIZE, 10)
};

export const server = {
  port: parseInt(process.env.SERVER_PORT || '3000', 10),
  host: process.env.SERVER_HOST || 'localhost',
  protocol: process.env.SERVER_PROTOCOL || 'http'
};

export const auth = {
  secret: process.env.AUTH_SECRET!,
  external_secret: process.env.EXTERNAL_AUTH_SECRET!,
  expiresIn: process.env.AUTH_EXPIRES_IN || '604800',
  algorithm: process.env.AUTH_ALGORITHM || 'HS256',
  issuer: process.env.AUTH_ISSUER!,
  audience: process.env.AUTH_AUDIENCE!,
};

export const refreshToken = {
  secret: envString(process.env.REFRESH_TOKEN_SECRET, process.env.AUTH_SECRET!),
  expiresIn: envString(process.env.REFRESH_TOKEN_EXPIRES_IN, '7d'),
  cookieName: envCookieName(process.env.REFRESH_TOKEN_COOKIE_NAME, 'cmms_refresh_token'),
  cookiePath: envString(process.env.REFRESH_TOKEN_COOKIE_PATH, '/'),
  cookieSecure: envBoolean(process.env.REFRESH_TOKEN_COOKIE_SECURE, environment.type === 'production'),
  cookieSameSite: envSameSite(process.env.REFRESH_TOKEN_COOKIE_SAMESITE, 'lax'),
  rotate: envBoolean(process.env.REFRESH_TOKEN_ROTATE, true),
  reuseGraceSeconds: Math.max(0, envNumber(process.env.REFRESH_TOKEN_REUSE_GRACE_SECONDS, 5))
};

export const cookieAuth = {
  accessCookieName: envCookieName(process.env.AUTH_ACCESS_COOKIE_NAME, 'cmms_access_token'),
  accountCookieName: envCookieName(process.env.AUTH_ACCOUNT_COOKIE_NAME, 'cmms_account_id'),
  stateCookieName: envCookieName(process.env.AUTH_STATE_COOKIE_NAME, 'cmms_auth_state'),
  csrfCookieName: envCookieName(process.env.AUTH_CSRF_COOKIE_NAME, 'cmms_csrf'),
  path: envString(process.env.AUTH_COOKIE_PATH, '/'),
  secure: envBoolean(process.env.AUTH_COOKIE_SECURE, environment.type === 'production'),
  sameSite: envSameSite(process.env.AUTH_COOKIE_SAMESITE, 'lax'),
  domain: envString(process.env.AUTH_COOKIE_DOMAIN, '')
};

const rawRequestDecryptEnabled = process.env.PAYLOAD_CRYPTO_REQUEST_ENABLED
  ?? process.env.PAYLOAD_CRYPTO_REQUEST_DECRYPT_ENABLED
  ?? process.env.PAYLOAD_CRYPTO_PAYLOAD_ENABLED;

const rawResponseEncryptEnabled = process.env.PAYLOAD_CRYPTO_RESPONSE_ENABLED
  ?? process.env.PAYLOAD_CRYPTO_RESPONSE_ENCRYPT_ENABLED;

const requestDecryptEnabled = envBoolean(rawRequestDecryptEnabled, false);
const responseEncryptEnabled = envBoolean(rawResponseEncryptEnabled, false);
const cryptoEnabled = envBoolean(
  process.env.PAYLOAD_CRYPTO_ENABLED,
  requestDecryptEnabled || responseEncryptEnabled
);

export const loginServiceKey = envString(process.env.INTERNAL_LOGIN_SERVICE_KEY, '');

export const payloadCrypto = {
  enabled: cryptoEnabled,
  strictMode: envBoolean(process.env.PAYLOAD_CRYPTO_STRICT_MODE, false),
  requestDecryptEnabled,
  responseEncryptEnabled,
  masterSecret: process.env.PAYLOAD_CRYPTO_MASTER_SECRET,
  bootstrapTtlSeconds: parseInt(process.env.PAYLOAD_CRYPTO_BOOTSTRAP_TTL_SECONDS || '300', 10),
  replayTtlSeconds: parseInt(process.env.PAYLOAD_CRYPTO_REPLAY_TTL_SECONDS || '300', 10)
};

export const redisConfig = {
  enabled: envBoolean(process.env.REDIS_ENABLED, false),
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  username: process.env.REDIS_USERNAME?.trim() || undefined,
  tls: envBoolean(process.env.REDIS_TLS, false),
  tlsServername: process.env.REDIS_TLS_SERVERNAME?.trim() || undefined,
  commandTimeoutMs: Number(process.env.REDIS_COMMAND_TIMEOUT_MS ?? 500),
  legacyAuditDrain: envBoolean(process.env.REDIS_LEGACY_AUDIT_DRAIN, false),
  db: parseInt(process.env.REDIS_DB || '0', 10),
  keyPrefix: process.env.REDIS_KEY_PREFIX || 'cmms',
  defaultTtlSeconds: parseInt(process.env.REDIS_DEFAULT_TTL_SECONDS || '300', 10),
  statusTtlSeconds: parseInt(process.env.REDIS_STATUS_TTL_SECONDS || '30', 10),
  connectTimeoutMs: parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || '3000', 10)
};

export const mailCredential = {
  host: process.env.MAIL_HOST!,
  port: parseInt(process.env.MAIL_PORT || '587', 10),
  secure: process.env.MAIL_SECURE === 'true',
  user: process.env.MAIL_USER!,
  pass: process.env.MAIL_PASS!,
  from: process.env.MAIL_FROM!,
  replyTo: process.env.MAIL_REPLY_TO || process.env.MAIL_FROM!,
  loginUrl: process.env.MAIL_LOGIN_URL!
};

export const externalAPI = {
  URL: process.env.PROCESSOR_API_URL,
};

export const permissionSync = {
  serviceKey: envString(process.env.PERMISSION_SYNC_SERVICE_KEY, '')
};

export const supportLogin = {
  serviceKey: envString(process.env.SUPPORT_LOGIN_SERVICE_KEY, ''),
  environment: envString(process.env.SUPPORT_LOGIN_ENVIRONMENT, process.env.NODE_ENV === 'production' ? 'production' : 'staging'),
  introspectionUrl: envString(process.env.SUPPORT_LOGIN_INTROSPECTION_URL, '')
};

export const storageConfig = {
  driver: process.env.STORAGE_DRIVER || 'local',
  baseUrl: process.env.STORAGE_BASE_URL || 'http://localhost:3000'
};

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
}

export const validateEnvConfig = (isProduction = environment.type === 'production'): ConfigValidationResult => {
  const errors: string[] = [];

  if (!Number.isInteger(server.port) || server.port <= 0 || server.port > 65535) {
    errors.push(`Invalid SERVER_PORT: ${process.env.SERVER_PORT}`);
  }

  if (!Number.isInteger(database.port) || database.port <= 0 || database.port > 65535) {
    errors.push(`Invalid DB_PORT: ${process.env.DB_PORT}`);
  }

  if (redisConfig.enabled && (!Number.isInteger(redisConfig.port) || redisConfig.port <= 0 || redisConfig.port > 65535)) {
    errors.push(`Invalid REDIS_PORT: ${process.env.REDIS_PORT}`);
  }

  if (redisConfig.enabled) {
    if (!Number.isInteger(redisConfig.db) || redisConfig.db < 0 ||
        !Number.isInteger(redisConfig.defaultTtlSeconds) || redisConfig.defaultTtlSeconds < 1 ||
        !Number.isInteger(redisConfig.connectTimeoutMs) || redisConfig.connectTimeoutMs < 1 ||
        !Number.isInteger(redisConfig.commandTimeoutMs) || redisConfig.commandTimeoutMs < 1) {
      errors.push('Redis DB, TTL and timeout settings must be valid integers.');
    }
    if (isProduction && (!redisConfig.tls || !redisConfig.username ||
        redisConfig.username === 'default' || !redisConfig.password || !process.env.REDIS_KEY_PREFIX?.trim())) {
      errors.push('Enabled production Redis requires REDIS_TLS=true, a named ACL user, a password, and an explicit REDIS_KEY_PREFIX.');
    }
  }
  if (payloadCrypto.enabled && !payloadCrypto.masterSecret) {
    errors.push('PAYLOAD_CRYPTO_MASTER_SECRET must be configured when payload cryptography is enabled.');
  }

  if (cookieAuth.sameSite === 'none' && !cookieAuth.secure) {
    errors.push('AUTH_COOKIE_SAMESITE=none requires AUTH_COOKIE_SECURE=true.');
  } else if (isProduction && !cookieAuth.secure) {
    errors.push('AUTH_COOKIE_SECURE must be true in production.');
  }

  if (refreshToken.cookieSameSite === 'none' && !refreshToken.cookieSecure) {
    errors.push('REFRESH_TOKEN_COOKIE_SAMESITE=none requires REFRESH_TOKEN_COOKIE_SECURE=true.');
  } else if (isProduction && !refreshToken.cookieSecure) {
    errors.push('REFRESH_TOKEN_COOKIE_SECURE must be true in production.');
  }

  if (isProduction) {
    if (!auth.secret || auth.secret.length < 16) {
      errors.push('AUTH_SECRET must be at least 16 characters long in production.');
    }
    if (!auth.issuer) {
      errors.push('AUTH_ISSUER must be specified in production.');
    }
    if (!auth.audience) {
      errors.push('AUTH_AUDIENCE must be specified in production.');
    }
    if (!database.databaseName) {
      errors.push('DB_NAME must be specified in production.');
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
};

