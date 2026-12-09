import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { MailerService } from '../../../core/mailer/mailer.service';
import { MailLogModel } from '../../communications/models/mailLog.model';
import { emailLoginService, CreateEmailLoginInput } from './email-login.service';

for (const fail of [false, true]) {
  test(`work-order email ${fail ? 'failure revokes credential' : 'delivers recipient link'} without logging it`, async t => {
    const previous = { ...process.env };
    process.env.EMAIL_LOGIN_ENABLED = 'true';
    process.env.EMAIL_LOGIN_APP_URL = 'https://example.test/cmms/';
    t.after(() => {
      for (const key of ['EMAIL_LOGIN_ENABLED', 'EMAIL_LOGIN_APP_URL']) {
        if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
      }
    });
    const secret = 'sensitive-email-credential';
    let logged: any;
    let delivered: any;
    t.mock.method(nodemailer, 'createTransport', (() => ({ async verify() {}, async sendMail(mail: any) {
      delivered = mail;
      if (fail) throw Error(secret);
      return { messageId: secret, response: secret };
    } })) as any);
    t.mock.method(MailLogModel.prototype, 'save', async function(this: any) { logged = this.toObject(); return this; });
    const issue = t.mock.method(emailLoginService, 'createEmailLoginLink', async (input: CreateEmailLoginInput) => {
      assert.equal(input.userId, 'recipient'); assert.equal(input.accountId, 'tenant');
      assert.equal(input.destination, '/work-order/details/order?source=email');
      return { url: `https://example.test/email-login#token=${secret}`, expiresAt: new Date(), credentialId: 'credential' };
    });
    const revoke = t.mock.method(emailLoginService, 'revokeCredential', async () => {});
    const request = new MailerService().sendWorkOrderMail({ _id: 'order', title: 'Work', order_no: 'WO1' },
      { _id: 'recipient', account_id: 'tenant', email: 'recipient@example.test' }, {});
    if (fail) await assert.rejects(request); else await request;
    assert.equal(issue.mock.callCount(), 1);
    assert.equal(delivered.to, 'recipient@example.test');
    assert.ok(delivered.html.includes(secret));
    assert.ok(!JSON.stringify(logged).includes(secret));
    assert.equal(revoke.mock.callCount(), fail ? 1 : 0);
  });
}

for (const mode of ['configured', 'disabled', 'issuance-unavailable'] as const) {
  test(`work-order email preserves the exact destination in ${mode} mode`, async t => {
    const previous = { ...process.env };
    process.env.EMAIL_LOGIN_APP_URL = 'https://example.test/cmms/';
    if (mode === 'disabled') process.env.EMAIL_LOGIN_ENABLED = 'false';
    else if (mode === 'issuance-unavailable') process.env.EMAIL_LOGIN_ENABLED = 'true';
    else delete process.env.EMAIL_LOGIN_ENABLED;
    t.after(() => {
      for (const key of ['EMAIL_LOGIN_ENABLED', 'EMAIL_LOGIN_APP_URL']) {
        if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
      }
    });
    let delivered = '';
    t.mock.method(nodemailer, 'createTransport', (() => ({
      async verify() {},
      async sendMail(mail: { html: string }) { delivered = mail.html; return {}; }
    })) as any);
    t.mock.method(MailLogModel.prototype, 'save', async function(this: InstanceType<typeof MailLogModel>) { return this; });
    const orderId = '63a1492110c33e75c8232933';
    const destination = `/work-order/details/${orderId}?source=email`;
    const passwordUrl = `https://example.test/cmms/login?returnUrl=${encodeURIComponent(destination)}`;
    const tokenUrl = 'https://example.test/cmms/email-login#token=fixture-only';
    const issue = t.mock.method(emailLoginService, 'createEmailLoginLink', async (input: CreateEmailLoginInput) => {
      assert.equal(input.destination, destination);
      if (mode === 'issuance-unavailable') throw Object.assign(new Error('Unavailable'), { status: 503 });
      return { url: tokenUrl, expiresAt: new Date(), credentialId: 'fixture-id' };
    });
    await new MailerService().sendWorkOrderMail({ _id: orderId, order_no: 'WO1', title: 'Inspect $& and {{detailsLink}}' },
      { _id: 'recipient', account_id: 'tenant', email: 'recipient@example.test' }, {});
    assert.equal(issue.mock.callCount(), mode === 'disabled' ? 0 : 1);
    assert.ok(delivered.includes(`href="${mode === 'configured' ? tokenUrl : passwordUrl}"`));
    assert.ok(delivered.includes(`href="${passwordUrl}"`));
    assert.ok(delivered.includes('Inspect $&amp; and {{detailsLink}}'));
    if (mode === 'configured') assert.equal(delivered.split(tokenUrl).length - 1, 1);
  });
}
