import assert from 'node:assert/strict';
import test from 'node:test';
import { UserModel } from '@modules/users/models/user.model';
import { companyService } from '@modules/company/services/company.service';
import { passwordService } from '@common/utils/bcrypt.helper';
import { TokenModel } from '../models/userToken.model';
import { userAuthentication, userAuthenticationToken } from '../services/authentication.service';
import { twoStepService } from './two-step.service';
import { renderTwoStepLoginEmail } from './two-step.mail';

test('two-step email template is available from the modular auth path', () => {
  const mail = renderTwoStepLoginEmail('1234');
  assert.match(mail.html, /1234/);
  assert.match(mail.text, /1234/);
  assert.doesNotMatch(mail.html, /\{\{CODE\}\}/);
});

for (const [handler, mode] of [[userAuthentication, 'login'], [userAuthenticationToken, 'authenticate']] as const) {
  test('enabled two-step ' + mode + ' issues a challenge without creating an access session', async t => {
    const user = {
      _id: '64a000000000000000000002', account_id: '64a000000000000000000001',
      user_role: 'admin', isVerified: true, password: 'synthetic-hash',
      passwordExpiredAt: new Date(Date.now() + 86400000)
    };
    const account = { _id: user.account_id, two_step_auth_enabled: true };
    t.mock.method(UserModel, 'findOne', (filter: any) =>
      filter.isFirstUser ? Promise.resolve(user) : { select: async () => user });
    t.mock.method(companyService, 'getAllCompanies', async () => [account] as any);
    t.mock.method(passwordService, 'comparePassword', async () => true);
    const challenge = { twoStepRequired: true as const, challengeToken: 'mock-challenge',
      expiresAt: new Date(), resendAvailableAt: new Date() };
    const issue = t.mock.method(twoStepService, 'issue', async (found: any, policy: any, responseMode: string) => {
      assert.equal(found, user);
      assert.equal(policy, account);
      assert.equal(responseMode, mode);
      return challenge;
    });
    const persist = t.mock.method(TokenModel.prototype, 'save', async () => { throw new Error('Unexpected session'); });
    let status = 0;
    let body: any;
    const res = { status(value: number) { status = value; return this; }, json(value: unknown) { body = value; } };
    await handler({ body: { username: 'test', password: 'synthetic-password' } } as any, res as any,
      error => { throw error; });
    assert.equal(status, 202);
    assert.deepEqual(body.data, challenge);
    assert.equal(issue.mock.callCount(), 1);
    assert.equal(persist.mock.callCount(), 0);
  });
}
