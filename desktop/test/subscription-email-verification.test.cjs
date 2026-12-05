'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SubscriptionBinding, providerEmailVerification, WEB_ORIGIN } = require('../lib/subscription-binding.cjs');

function fixture(options = {}) {
  const state = { challenge: false, confirmed: false, linkClicks: 0, statusReads: 0, opened: 0, closed: 0, front: 0 };
  const person = { email: 'owner@example.test', password: 'fixture-password', seed: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' };
  const dialog = { count: async () => state.challenge ? 1 : 0, innerText: async () => 'Link ChatGPT\nWe sent a 6-digit code to your email. It expires in 10 minutes.\nCode\nConfirm' };
  const page = {
    isClosed: () => false, url: () => WEB_ORIGIN + '/byok', goto: async () => {}, bringToFront: async () => { state.front++; },
    locator: () => ({ filter: () => dialog }),
    evaluate: async (_fn, arg) => {
      if (!arg) return { user: { email: person.email } };
      state.statusReads++;
      return [{ result: { data: state.confirmed ? { state: 'connected', email: person.email } : { state: 'disconnected' } } }];
    },
    getByRole: () => ({ count: async () => 1, click: async () => { state.linkClicks++; state.challenge = true; } }),
  };
  let checks = 0;
  const manager = new SubscriptionBinding({
    home: 'fixture-only', timeout: options.timeout || 8000,
    service: { config: {}, request: async () => ++checks === 1 ? { state: 'disconnected' } : { state: 'connected', email: person.email } },
    browserFactory: async () => { state.opened++; return { page, close: async () => { state.closed++; } }; },
  });
  return { state, person, page, dialog, manager, start: () => manager.start({ account_id: 'selected', mode: 'browser', text: [person.email, person.password, person.seed].join('----') }) };
}

async function waiting(manager) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (manager.snapshot().rows[0].stage === 'email_verification') return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('Mailbox verification was not surfaced');
}

test('recognizes only a visible email-code dialog without reading its code', async () => {
  const f = fixture();
  assert.equal(await providerEmailVerification(f.page), false);
  f.state.challenge = true;
  assert.equal(await providerEmailVerification(f.page), true);
  f.dialog.innerText = async () => 'Enter the code from your authenticator app';
  assert.equal(await providerEmailVerification(f.page), false);
});

test('mailbox verification waits, opens the browser and cancels without another code or status poll', async () => {
  const f = fixture();
  const started = await f.start();
  await waiting(f.manager);
  const before = f.state.statusReads;
  await new Promise(resolve => setTimeout(resolve, 750));
  const row = f.manager.snapshot().rows[0];
  assert.equal(row.status, 'waiting');
  assert.match(row.message, /邮箱验证码/);
  assert.match(row.message, /不是 2FA/);
  assert.equal(row.verified, undefined);
  assert.equal(f.state.statusReads, before);
  assert.equal(f.state.linkClicks, 1);
  assert.ok(!JSON.stringify(row).includes(f.person.password));
  assert.ok(!JSON.stringify(row).includes(f.person.seed));
  await f.manager.open(started.id);
  assert.equal(f.state.front, 1);
  await f.manager.cancel(started.id);
  assert.equal(f.manager.snapshot().rows[0].status, 'cancelled');
  assert.equal(f.state.closed, 1);
});

test('verification completed in the browser resumes and verifies the selected subscription', async () => {
  const f = fixture();
  await f.start();
  await waiting(f.manager);
  f.state.challenge = false;
  f.state.confirmed = true;
  await f.manager.batch.task;
  const row = f.manager.snapshot().rows[0];
  assert.equal(row.status, 'completed');
  assert.equal(row.verified, true);
  assert.equal(row.bound_email, f.person.email);
  assert.equal(f.state.linkClicks, 1);
  assert.equal(f.state.closed, 1);
});

test('an unanswered mailbox challenge ends with a specific error and never claims a binding', async () => {
  const f = fixture({ timeout: 1600 });
  await f.start();
  await f.manager.batch.task;
  const row = f.manager.snapshot().rows[0];
  assert.equal(row.status, 'failed');
  assert.equal(row.error_code, 'email_verification_required');
  assert.equal(row.verified, undefined);
  assert.equal(f.state.linkClicks, 1);
});
