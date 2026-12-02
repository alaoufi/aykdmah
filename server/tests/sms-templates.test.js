const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../services/integrations/smsTemplates');

// AYK-527: the request each template builds, compared with what the provider's documentation asks for.
const build = (provider, extra = {}, to = '+966512345678') => t.buildRequest({
  config: { ...t.TEMPLATES[provider], provider, sender: 'AnyService', username: 'acct', ...extra }, apiKey: 'KEY1234', to, message: 'كود 4821' });

test('Taqnyat: POST JSON, Bearer key, recipients as a list in 9665 form, sender', () => {
  const r = build('taqnyat');
  assert.equal(r.url, 'https://api.taqnyat.sa/v1/messages');
  assert.equal(r.method, 'POST');
  assert.equal(r.headers.Authorization, 'Bearer KEY1234');
  assert.equal(r.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(r.body), { recipients: ['966512345678'], body: 'كود 4821', sender: 'AnyService' });
});

test('Unifonic: form-urlencoded with the key as AppSid, Recipient, Body, SenderID, no Authorization header', () => {
  const r = build('unifonic');
  assert.equal(r.url, 'https://el.cloud.unifonic.com/rest/SMS/messages');
  assert.equal(r.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(r.headers.Authorization, undefined);
  const form = new URLSearchParams(r.body);
  assert.deepEqual(Object.fromEntries(form), { Recipient: '966512345678', Body: 'كود 4821', SenderID: 'AnyService', AppSid: 'KEY1234' });
});

test('Msegat: JSON with userName, numbers, userSender, apiKey, msg', () => {
  const r = build('msegat');
  assert.equal(r.url, 'https://www.msegat.com/gw/sendsms.php');
  assert.deepEqual(JSON.parse(r.body), { numbers: '966512345678', msg: 'كود 4821', userSender: 'AnyService', userName: 'acct', apiKey: 'KEY1234' });
});

test('custom: a named header for the key, a plus-form phone, extra fixed fields (one name=value per line)', () => {
  const r = build('custom', { api_url: 'https://sms.example.com/send', auth_mode: 'header', auth_name: 'X-Api-Key', phone_format: '+9665', extra_fields: 'type=otp\nlang = ar\nbroken line' });
  assert.equal(r.headers['X-Api-Key'], 'KEY1234');
  assert.equal(r.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(r.body), { type: 'otp', lang: 'ar', to: '+966512345678', message: 'كود 4821', sender: 'AnyService' });
  assert.equal(build('custom', { api_url: 'https://sms.example.com/send', auth_mode: 'none' }).headers.Authorization, undefined);
});

test('the phone is converted to the three forms from whatever the site stored', () => {
  for (const raw of ['+966512345678', '966512345678', '0512345678', '512345678', '00966512345678']) {
    assert.equal(t.formatPhone(raw, '9665'), '966512345678', raw);
    assert.equal(t.formatPhone(raw, '+9665'), '+966512345678', raw);
    assert.equal(t.formatPhone(raw, '05'), '0512345678', raw);
  }
});

test('the API address: https on a public name only', () => {
  for (const bad of ['http://api.example.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://[::1]/x', 'https://api.example.com:8443/x',
    'https://user:pw@api.example.com/x', 'https://sms.internal/x', 'https://printer.local/x', 'https://nas.lan/x', 'https://box.home/x', 'https://svc.corp/x',
    'https://intranet/x', 'https://10.0.0.5/x', 'not a url', '']) assert.throws(() => t.safeApiUrl(bad), undefined, bad);
  assert.equal(t.safeApiUrl('https://api.example.com/v1/send'), 'https://api.example.com/v1/send');
  assert.equal(t.safeApiUrl('https://api.example.com:443/v1'), 'https://api.example.com/v1');
});

test('success is judged by the HTTP status and, when set, the success field with its accepted values', () => {
  const cfg = { success_field: 'code', success_values: '1, M0000' };
  assert.equal(t.judgeResponse(cfg, 200, '{"code":"M0000"}').ok, true);
  assert.equal(t.judgeResponse(cfg, 200, '{"code":1}').ok, true);
  assert.equal(t.judgeResponse(cfg, 200, '{"code":"E1"}').ok, false);
  assert.equal(t.judgeResponse(cfg, 200, 'not json').ok, false);
  assert.equal(t.judgeResponse(cfg, 200, '{}').ok, false);
  assert.equal(t.judgeResponse(cfg, 500, '{"code":1}').ok, false);
  assert.equal(t.judgeResponse({ success_field: '' }, 202, 'anything').ok, true);
  assert.equal(t.judgeResponse({ success_field: 'data.ok', success_values: 'true' }, 200, '{"data":{"ok":true}}').ok, true);
});
