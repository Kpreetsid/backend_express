import assert from 'node:assert/strict';
import test from 'node:test';
import type { TwoStepRecord, TwoStepStore } from './two-step.model';
import { createTwoStepService } from './two-step.service';

function fixture() {
  let now = Date.UTC(2026, 0, 1);
  let record: TwoStepRecord | null = null;
  let sendHook: () => void = () => undefined;
  const codes = ['1234', '5678', '9876'];
  const user = { _id: '64a000000000000000000002', account_id: '64a000000000000000000001',
    user_status: 'active', isVerified: true, email: 'user@example.test', password: 'synthetic-hash' };
  const account = { _id: user.account_id, account_status: 'active', visible: true, two_step_auth_enabled: true };
  function matches(filter: Record<string, unknown>): boolean {
    return record !== null && Object.entries(filter).every(([key, expected]) => {
      const value = record?.[key as keyof TwoStepRecord];
      if (expected && typeof expected === 'object' && value !== null && value !== undefined) {
        const boundary = expected as { $gt?: Date; $lt?: number; $lte?: Date };
        if (boundary.$gt !== undefined) return Number(value) > Number(boundary.$gt);
        if (boundary.$lt !== undefined) return Number(value) < boundary.$lt;
        if (boundary.$lte !== undefined) return Number(value) <= Number(boundary.$lte);
      }
      return value === expected;
    });
  }
  const store: TwoStepStore = {
    read: async filter => matches(filter) ? record : null,
    initialize: async initial => { record ??= initial; },
    compareAndSet: async (filter, next) => {
      if (!matches(filter)) return false;
      record = next;
      return true;
    }
  };
  const service = createTwoStepService({
    store, now: () => now, secret: () => 'synthetic-two-step-secret-for-unit-tests-only',
    randomCode: () => codes.shift() ?? '0000', loadUser: async () => user,
    loadAccount: async () => account, send: async () => sendHook()
  });
  return {
    service, issue: () => service.issue(user, account, 'login', now),
    advance: (ms: number) => { now += ms; },
    onSend: (hook: () => void) => { sendHook = hook; }
  };
}

test('a failed resend preserves the delivered code without clearing the resend cooldown', async () => {
  const f = fixture();
  const first = await f.issue();
  f.advance(60_000);
  f.onSend(() => { throw new Error('Synthetic SMTP refusal'); });

  await assert.rejects(f.service.resend(first.challengeToken), { code: 'TWO_STEP_UNAVAILABLE' });
  await assert.rejects(f.service.resend(first.challengeToken), { code: 'TWO_STEP_RATE_LIMITED' });
  assert.equal((await f.service.consume(first.challengeToken, '1234')).responseMode, 'login');
});

test('does not preserve a verification code whose original lifetime ended during a failed resend', async () => {
  const f = fixture();
  const first = await f.issue();
  f.advance(299_950);
  f.onSend(() => { f.advance(50); throw new Error('Synthetic SMTP refusal'); });

  await assert.rejects(f.service.resend(first.challengeToken), { code: 'TWO_STEP_UNAVAILABLE' });
  await assert.rejects(f.service.consume(first.challengeToken, '1234'), { code: 'TWO_STEP_INVALID' });
});

test('a successful resend replaces the original challenge and keeps the sign-in response mode', async () => {
  const f = fixture();
  const first = await f.issue();
  f.advance(60_000);
  const second = await f.service.resend(first.challengeToken);

  assert.notEqual(second.challengeToken, first.challengeToken);
  await assert.rejects(f.service.consume(first.challengeToken, '1234'), { code: 'TWO_STEP_INVALID' });
  assert.equal((await f.service.consume(second.challengeToken, '5678')).responseMode, 'login');
});
