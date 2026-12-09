import assert from 'node:assert/strict';
import test from 'node:test';
import { MailerService } from '@core/mailer/mailer.service';
import { accountAccessService } from '@modules/users/services/account-access.service';
import { RoleManager } from '@modules/users/constants/account-role-menu.constant';
import { usersService } from '@modules/users/services/user.service';
import { AccountModel } from '@modules/company/models/account.model';
import * as transactions from '@common/utils/transaction.helper';
import { verificationChallenges } from './verification-challenge.service';
import { analysisFeatureService } from '@modules/settings/services/analysisFeature.service';
import { registrationService } from './registration.service';

const registration = {
  email: 'maintenance@example.com', password: 'Signup123!', verificationCode: '123456',
  account_name: 'Maintenance Co', type: 'Manufacturing'
};

for (const profile of [undefined, 'cmms_only', 'standard_account', 'oem'] as const) {
  test(`registration saves the server template for ${profile ?? 'an omitted profile'}`, async t => {
    t.mock.method(verificationChallenges, 'consumeOtp', async () => {});
    t.mock.method(transactions, 'withTransaction', async (work: Function) => work());
    t.mock.method(AccountModel, 'find', () => ({ session: async () => [] }));
    const insert = t.mock.method(AccountModel.collection, 'insertOne', async (doc: any) => ({
      acknowledged: true, insertedId: doc._id
    }));
    t.mock.method(usersService, 'createNewUser', async () => ({ userDetails: {} }));
    t.mock.method(MailerService.prototype, 'sendRegistrationConfirmation', async () => true);
    t.mock.method(analysisFeatureService, 'createFeatureData', async () => ({}));

    await registrationService.verifyOTPCode({
      ...registration, ...(profile === undefined ? {} : { experience_profile: profile }),
      account_role_menu: { pdm: { view: true } }
    });

    assert.equal(insert.mock.callCount(), 1);
    const [account] = insert.mock.calls[0].arguments;
    const selected = profile ?? 'cmms_only';
    const template = RoleManager.getRoleMenu(selected);
    assert.equal(account.experience_profile, selected);
    assert.deepEqual(account.account_role_menu, template);
    assert.equal(RoleManager.detectRoleMenuProfile(account.account_role_menu), selected);
    assert.deepEqual(accountAccessService.getAccountRoleMenu(account), template);
  });
}

test('an unsupported profile is rejected before consuming the OTP', async t => {
  const consume = t.mock.method(verificationChallenges, 'consumeOtp', async () => {});
  await assert.rejects(
    registrationService.verifyOTPCode({ ...registration, experience_profile: 'unknown' }),
    { message: 'Invalid experience profile', status: 400 }
  );
  assert.equal(consume.mock.callCount(), 0);
});
