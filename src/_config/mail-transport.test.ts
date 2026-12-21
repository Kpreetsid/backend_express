import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';

Object.assign(process.env, {
  MAIL_BACKEND: 'django.core.mail.backends.smtp.EmailBackend',
  MAIL_HOST: 'smtp.example.test', MAIL_PORT: '587', MAIL_TIMEOUT: '7',
  MAIL_USE_TLS: 'True', MAIL_USER: 'mailer', MAIL_PASS: randomBytes(16).toString('hex'),
  MAIL_FROM: '', DEFAULT_FROM_EMAIL: 'sender@example.test'
});
const { mailCredential } = require('../configDB') as typeof import('../configDB');
const { smtpOptions, mailSender } = require('./mail-transport') as typeof import('./mail-transport');
const { createTwoStepMailer } = require('../user/two-step/two-step.mail') as typeof import('../user/two-step/two-step.mail');

test('verification uses the configured SMTP timeout in seconds and fallback sender', async () => {
  let options: any;
  let from: string | undefined;
  const mailer = createTwoStepMailer(settings => {
    options = settings;
    return { sendMail: async message => {
      from = message.from;
      return { accepted: [message.to], rejected: [] };
    } };
  });
  await mailer.send('recipient@example.test', String(randomInt(1000, 10000)));
  assert.equal(options.connectionTimeout, 7000);
  assert.equal(options.greetingTimeout, 7000);
  assert.equal(options.socketTimeout, 7000);
  assert.equal(options.secure, false);
  assert.equal(options.requireTLS, true);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(from, 'Presage Insights <sender@example.test>');
});

test('unsupported mail backend fails before delivery', async t => {
  const backend = mailCredential.backend;
  t.after(() => { mailCredential.backend = backend; });
  mailCredential.backend = 'unsupported';
  const mailer = createTwoStepMailer(() => ({
    sendMail: async message => ({ accepted: [message.to] })
  }));
  await assert.rejects(mailer.send('recipient@example.test', String(randomInt(1000, 10000))),
    { code: 'TWO_STEP_UNAVAILABLE' });
});

test('SMTP uses STARTTLS on 587 and implicit TLS on 465', t => {
  const original = { ...mailCredential };
  t.after(() => { Object.assign(mailCredential, original); });
  assert.equal(smtpOptions().requireTLS, true);
  mailCredential.useTLS = false;
  assert.equal(smtpOptions().requireTLS, false);
  assert.equal(smtpOptions(true).requireTLS, true);
  mailCredential.port = 465;
  assert.equal(smtpOptions().secure, true);
  assert.equal(smtpOptions().requireTLS, false);
  mailCredential.from = 'Alerts <alerts@example.test>';
  assert.equal(mailSender(), 'Alerts <alerts@example.test>');
});

test('invalid SMTP settings cannot fall back to local delivery or an unbounded timeout', t => {
  const original = { ...mailCredential };
  t.after(() => { Object.assign(mailCredential, original); });
  for (const invalid of [{ port: NaN }, { port: 65536 }, { host: '' }, { from: '' }, { timeout: 0 }, { timeout: NaN }]) {
    Object.assign(mailCredential, original, invalid);
    assert.throws(() => smtpOptions(), /Invalid SMTP configuration/);
  }
});

test('general mail requires the target recipient and reports only anonymous SMTP acceptance', async t => {
  const { MailerService } = require('./mailer') as typeof import('./mailer');
  const { MailLogModel } = require('../models/mailLog.model');
  const to = 'recipient@example.test';
  const accepted = ['other@example.test'];
  const rejected: string[] = [];
  const receipt = { accepted, rejected, response: '250 OK exampleQueueId12345' };
  t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: async () => receipt }));
  const statuses: string[] = [];
  t.mock.method(MailLogModel.prototype, 'save', async function (this: { status: string }) {
    statuses.push(this.status);
  });
  const logs: string[] = [];
  for (const method of ['log', 'info', 'error'] as const) {
    t.mock.method(console, method, (...args: unknown[]) => logs.push(JSON.stringify(args)));
  }
  const mailer = new MailerService();
  const send = () => mailer.sendPasswordChangeConfirmation({ email: to, firstName: 'Test' });
  await assert.rejects(send(), /SMTP/);
  accepted[0] = to;
  rejected.push('other@example.test');
  await assert.rejects(send(), /SMTP/);
  rejected.pop();
  await send();
  assert.deepEqual(statuses, ['failed', 'failed', 'success']);
  assert.match(logs.join(' '), /exampleQueueId12345/);
  assert.doesNotMatch(logs.join(' '), /@example.test/);
});
