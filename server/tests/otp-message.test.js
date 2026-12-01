const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { otpSmsText } = require('../utils/otpMessage');
const { translate, SUPPORTED } = require('../utils/i18n');

const none = async () => null;

// AYK-520/521: the SMS with a verification code, as the owner wrote it, kept in the site's texts in the 11 languages.
test('the Arabic SMS carries the four-digit code, the do-not-share line and the site address, in three lines', async () => {
  const text = await otpSmsText('4821', 'ar', { loadEdited: none });
  assert.equal(text, 'رمز التحقق الخاص بك هو: 4821\nلا تشارك الرمز مع شخص آخر\ntrbhh.sa');
  assert.equal(text.split('\n').length, 3);
});

test('every language has its own text with the code and the address; an unknown language falls back to Arabic', async () => {
  assert.equal(SUPPORTED.length, 11);
  const seen = new Set();
  for (const lang of SUPPORTED) {
    const text = await otpSmsText('7390', lang, { loadEdited: none });
    assert.ok(text.includes('7390') && text.endsWith('\ntrbhh.sa') && !text.includes('{{'), lang);
    assert.equal(text.split('\n').length, 3, lang);
    seen.add(text);
  }
  assert.equal(seen.size, 11, 'eleven different texts, not one copied');
  assert.equal(await otpSmsText('7390', 'xx', { loadEdited: none }), await otpSmsText('7390', 'ar', { loadEdited: none }));
});

test('the server defaults are the very texts in the client locale files (the ones the administration edits)', () => {
  for (const lang of SUPPORTED) {
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, '../../client/src/i18n/locales', `${lang}.json`), 'utf8'));
    assert.equal(file.auth.sms_otp, translate(lang, 'sms_otp'), lang);
  }
});

test('a text edited by the administration is used for that language, but only if it still carries the code', async () => {
  const edited = async lang => (lang === 'ar' ? 'كودك {{code}} — لا تشاركه' : null);
  assert.equal(await otpSmsText('1234', 'ar', { loadEdited: edited }), 'كودك 1234 — لا تشاركه');
  assert.equal(await otpSmsText('1234', 'en', { loadEdited: edited }), 'Your verification code is: 1234\nDo not share this code with anyone\ntrbhh.sa');
});
