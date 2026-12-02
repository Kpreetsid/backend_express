import { CorsOptions } from 'cors';

const splitOrigins = (value?: string): string[] => {
  return (value || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const configuredOrigins = () => process.env.ALLOWED_ORIGINS ?? process.env.SOCKET_CORS_ORIGIN;
const localDevelopment = () => ['development', 'test'].includes(process.env.NODE_ENV || '');

export const getAllowedOrigins = (): string[] => {
  const configured = configuredOrigins();
  if (configured !== undefined) return [...new Set(splitOrigins(configured))];
  if (process.env.NODE_ENV === 'production') return ['https://app.presageinsights.ai'];
  if (localDevelopment() || process.env.NODE_ENV === 'development') return ['https://new.presageinsights.ai'];
  return [];
};

export const isOriginAllowed = (origin?: string): boolean => {
  if (!origin || getAllowedOrigins().includes(origin)) return true;
  return configuredOrigins() === undefined && localDevelopment()
    && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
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
