import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { usersService } from '@modules/users/services/user.service';
import { registrationController } from './registration.controller';
import { resetPasswordController } from './resetPassword.controller';
import { verificationController } from './verification.controller';

for (const [flow, controller] of [['registration', registrationController],
  ['password reset', resetPasswordController], ['email verification', verificationController]] as const) {
  test(flow + ' rejects malformed OTP input before account lookup or password handling', async t => {
    const lookup = t.mock.method(usersService, 'getAllUsers', async () => []);
    for (const body of [undefined, { email: 'user@example.test', verificationCode: 'abcdef' },
      { email: 'user@example.test', verificationCode: 123456 }]) {
      const req = { body } as Request;
      const res = {} as Response;
      let forwardedError: unknown;
      await controller.userOTPVerification(req, res, error => { forwardedError = error; });
      assert.ok(forwardedError instanceof Error);
      assert.equal((forwardedError as Error & { status?: number }).status, 400);
      assert.match(forwardedError.message, /OTP|verification code/i);
    }
    assert.equal(lookup.mock.callCount(), 0);
  });
}
