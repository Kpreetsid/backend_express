import { mailCredential } from '../../configDB';
import nodemailer from 'nodemailer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { confirmSmtpAcceptance, mailSender, smtpOptions } from '../../_config/mail-transport';

type TransportFactory = (options: any) => { sendMail: (payload: any) => Promise<any> };
const unavailable = () => Object.assign(new Error('Verification email could not be delivered. Please try again later.'),
  { status: 503, code: 'TWO_STEP_UNAVAILABLE' });

export function renderTwoStepLoginEmail(code: string): { text: string; html: string } {
  // The only dynamic HTML value is restricted to four digits, so it cannot
  // introduce markup. Do not interpolate recipient data or challenge tokens.
  if (!/^\d{4}$/.test(code)) throw unavailable();
  const template = readFileSync(join(__dirname, '../../public/twoStepLogin.template.html'), 'utf8');
  return {
    text: `Your Presage CMMS login verification code is ${code}. Enter it on the sign-in screen. It expires in five minutes. Do not share this code with anyone. If you did not request this sign-in, you can ignore this email.`,
    html: template.replace(/\{\{CODE\}\}/g, code)
  };
}

export function createTwoStepMailer(createTransport: TransportFactory = nodemailer.createTransport) {
  return {
    async send(email: string, code: string): Promise<void> {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^\d{4}$/.test(code)) throw unavailable();
      try {
        const message = renderTwoStepLoginEmail(code);
        // Always encrypt verification codes and keep them out of mail_logs.
        const transporter = createTransport(smtpOptions(true));
        const info = await transporter.sendMail({
          from: mailSender(), to: email,
          ...(mailCredential.replyTo ? { replyTo: mailCredential.replyTo } : {}),
          subject: 'Your Presage CMMS login verification code',
          headers: { IsTransactional: 'True' },
          ...message,
          sensitive: true
        });
        confirmSmtpAcceptance(email, info);
      } catch {
        // Never retain or log SMTP exceptions: they may contain credentials or code.
        throw unavailable();
      }
    }
  };
}

export const twoStepMailer = createTwoStepMailer();
