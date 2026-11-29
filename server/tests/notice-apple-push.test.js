const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// AYK-513: a site notice (new request, offer, ...) reaches the iPhone app through Apple (APNs); an Android phone keeps
// getting it through Chrome's push, so the Android token is not sent a second copy.
test('a notice goes to the iPhone tokens only, with its title, text and link', async () => {
  const dbPath = require.resolve('../config/database');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
    query: async () => [{ token: 'ab'.repeat(32) }, { token: 'cZ1:APA91b' + 'x'.repeat(40) }],
  } };
  delete require.cache[require.resolve('../services/fcmService')];
  const apns = require('../services/apnsService');
  const calls = [];
  apns.send = async (tokens, data, options) => { calls.push({ tokens, data, options }); return tokens.length; };
  const fcm = require('../services/fcmService');
  const sent = await fcm.sendToUser(7, { kind: 'notice', tag: 'n-new_offer-5', url: '/requests/5', title: 'عرض جديد', body: 'نص' }, { ttlSeconds: 86400, appleOnly: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tokens, ['ab'.repeat(32)], 'only the Apple token');
  assert.equal(calls[0].data.title, 'عرض جديد');
  assert.equal(calls[0].data.url, '/requests/5');
  assert.equal(calls[0].options.ttlSeconds, 86400);
  assert.equal(sent, 1);
  delete require.cache[dbPath];
});
