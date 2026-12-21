import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { mailCredential } from '../configDB';

export function smtpOptions(requireEncryption = false): SMTPTransport.Options {
  const { backend, host, port, user, pass, timeout, useTLS, from } = mailCredential;
  if (!['smtp', 'django.core.mail.backends.smtp.emailbackend'].includes(backend.toLowerCase())) {
    throw new Error('Unsupported MAIL_BACKEND. Configure SMTP.');
  }
  const timeoutMs = timeout * 1000;
  if (!host?.trim() || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new Error('Invalid SMTP configuration. Check host, port, credentials, sender and timeout.');
  }
  const secure = port === 465;
  return {
    host, port, secure,
    requireTLS: !secure && (useTLS || requireEncryption),
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user, pass },
    connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true
  };
}

export function mailSender(): string {
  const { from } = mailCredential;
  return from.includes('<') ? from : `Presage Insights <${from}>`;
}

export function confirmSmtpAcceptance(to: string, info: {
  accepted?: Array<string | { address: string }>;
  rejected?: unknown[];
  response?: string;
}): void {
  const accepted = info?.accepted;
  const recipient = accepted?.[0];
  const address = typeof recipient === 'string' ? recipient : recipient?.address;
  if (!Array.isArray(accepted) || accepted.length !== 1 || info.rejected?.length ||
      address?.toLowerCase() !== to.trim().toLowerCase()) {
    throw new Error('SMTP did not confirm the intended recipient.');
  }
  // Mail Manager supplies an ingress ID. Never log raw SMTP replies or recipient lists.
  const ingressId = /^250 OK ([a-z0-9]{12,128})$/i.exec(info.response || '')?.[1];
  console.info('SMTP accepted email. Delivery unconfirmed.', ingressId ? { ingressId } : {});
}
