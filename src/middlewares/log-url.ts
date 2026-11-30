import type { Request } from 'express';

// Only paths declared in the router are safe to log. Unmatched URLs may contain private values.
export function logRoute(req: Request): string {
  return typeof req.route?.path === 'string' ? req.route.path : '[unmatched]';
}

export function logOrigin(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.origin : '';
  } catch {
    return '';
  }
}
