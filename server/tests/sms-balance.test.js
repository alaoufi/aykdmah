const test = require('node:test');
const assert = require('node:assert');
const sms = require('../services/integrations/sms');
const watch = require('../services/smsBalanceWatch');

// AYK-523: the Taqnyat balance, read with the same Bearer token, nothing else is sent.
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('the Taqnyat balance is read as a number with currency and expiry', async () => {
  let seen;
  const fetcher = async (url, opts) => { seen = { url, opts }; return ok({ balance: '2044.000', currency: 'SAR', accountStatus: 'active', accountExpiryDate: '2027-01-01' })(); };
  const r = await sms.taqnyat.balance({ credentials: { token: 'tok' }, config: {} }, fetcher);
  assert.deepStrictEqual(r, { supported: true, balance: 2044, currency: 'SAR', status: 'active', expires: '2027-01-01' });
  assert.strictEqual(seen.url, 'https://api.taqnyat.sa/account/balance');
  assert.strictEqual(seen.opts.method, 'GET');
});

test('a missing token, a refused call and an answer without balance are reported, not hidden', async () => {
  await assert.rejects(sms.taqnyat.balance({ credentials: {}, config: {} }, ok({})));
  await assert.rejects(sms.taqnyat.balance({ credentials: { token: 't' }, config: {} }, async () => ({ ok: false, status: 401, json: async () => ({ message: 'bad' }) })));
  await assert.rejects(sms.taqnyat.balance({ credentials: { token: 't' }, config: {} }, ok({ currency: 'SAR' })));
});

test('the watcher stays quiet when the gateway cannot tell the balance, and when the balance is enough', async () => {
  const none = await watch.checkAfterSend({ force: true, resolve: async () => ({ adapter: {}, integration: {} }) });
  assert.strictEqual(none, null);
  const fine = await watch.checkAfterSend({ force: true, ask: async () => ({ supported: true, balance: 1e9, currency: 'SAR' }), resolve: async () => ({ adapter: { balance() {} }, integration: { credentials: {} } }) });
  assert.strictEqual(fine.low, false);
});

test('the watcher checks at most once per six hours', async () => {
  let calls = 0;
  const resolve = async () => { calls++; return { adapter: {}, integration: {} }; };
  const t = Date.now() + 10 * 3600 * 1000;
  await watch.checkAfterSend({ now: t, resolve });
  await watch.checkAfterSend({ now: t + 60 * 1000, resolve });
  assert.strictEqual(calls, 1);
});
