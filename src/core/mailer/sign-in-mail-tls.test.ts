import assert from 'node:assert/strict';
import test from 'node:test';
import nodemailer from 'nodemailer';
import { MailerService } from './mailer.service';
import { MailLogModel } from '@modules/communications/models/mailLog.model';
import { verificationChallenges } from '@modules/auth/services/verification-challenge.service';
import { createTwoStepMailer } from '@modules/auth/two-step/two-step.mail';
import { mailCredential } from '@core/config/env.config';

test('general mail escapes template values and supplies transactional headers', async t => {
  let options: any, message: any;
  t.mock.method(nodemailer, 'createTransport', ((value: any) => {
    options = value;
    return { sendMail: async (mail: any) => { message = mail; return { messageId: 'fixture' }; } };
  }) as any);
  t.mock.method(MailLogModel.prototype, 'save', async function(this: InstanceType<typeof MailLogModel>) { return this; });
  await new MailerService().sendUserCreatedMail({ userName: '<script>fixture</script>', userEmail: 'fixture@example.test' });
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.ok(message.html.includes('&lt;script&gt;fixture&lt;/script&gt;'));
  assert.equal(message.headers['Auto-Submitted'], 'auto-generated');
  assert.ok(message.text);
});

for (const profile of [
  { port: 587, secure: false, implicitTls: false },
  { port: 465, secure: false, implicitTls: true },
  { port: 2465, secure: true, implicitTls: true },
]) test(`sign-in mail uses verified TLS for both OTP formats on port ${profile.port}`, async t => {
  const original = { port: mailCredential.port, secure: mailCredential.secure };
  Object.assign(mailCredential, { port: profile.port, secure: profile.secure });
  t.after(() => { Object.assign(mailCredential, original); });
  const sent: Array<{ options: any; subject: string }> = [];
  const factory = (options: any) => ({
    async verify() {},
    async sendMail(mail: { subject: string; to: string }) {
      sent.push({ options, subject: mail.subject });
      return { accepted: [mail.to], rejected: [] };
    },
  });
  t.mock.method(nodemailer, 'createTransport', factory as any);
  t.mock.method(MailLogModel.prototype, 'save', async function(this: InstanceType<typeof MailLogModel>) { return this; });
  t.mock.method(verificationChallenges, 'issueOtp', async () => '012345');
  const user = { email: 'test-inbox@example.test', firstName: 'Test' };
  assert.equal(await new MailerService().sendVerificationCode(user, 'password-reset'), true);
  await createTwoStepMailer(factory).send(user.email, '0123');
  assert.equal(sent.length, 2);
  for (const { options, subject } of sent) {
    assert.equal(options.secure, profile.implicitTls, subject);
    assert.equal(options.requireTLS, true, subject);
    assert.deepEqual(options.tls, { rejectUnauthorized: true, minVersion: 'TLSv1.2' }, subject);
  }
});
