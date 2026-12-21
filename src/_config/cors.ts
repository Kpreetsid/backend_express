import { CorsOptions } from 'cors';

const splitOrigins = (value?: string): string[] => {
  return (value || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const defaultAllowedOrigins = [
  'http://localhost:4200',
  'http://localhost:4300',
  'http://192.168.68.128:4200',
  'http://192.168.68.125:4200',
  'https://new.presageinsights.ai',
  'https://app.presageinsights.ai'
];

export const getAllowedOrigins = (): string[] => {
  const configured = splitOrigins(process.env.ALLOWED_ORIGINS || process.env.SOCKET_CORS_ORIGIN);
  if (configured.length) return Array.from(new Set([...configured, ...defaultAllowedOrigins]));

  if (process.env.NODE_ENV === 'production') {
    return defaultAllowedOrigins;
  }

  return defaultAllowedOrigins;
};

export const isOriginAllowed = (origin?: string): boolean => {
  if (!origin) return true;

  const allowedOrigins = getAllowedOrigins();
  if (allowedOrigins.includes(origin)) return true;

  if (process.env.NODE_ENV !== 'production') {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  }

  return false;
};

export const corsOptions: CorsOptions = {
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  exposedHeaders: ['X-CMMS-Payload-Encrypted', 'X-CMMS-Crypto-Key-Id', 'X-CMMS-Crypto-Timestamp', 'X-CMMS-Crypto-Nonce'],
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Origin is not allowed by CORS policy'));
  }
};
