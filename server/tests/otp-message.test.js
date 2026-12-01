const test = require('node:test');
const assert = require('node:assert');
const { otpSmsText } = require('../utils/otpMessage');

// AYK-520: the SMS with a verification code, as the owner wrote it.
test('the SMS carries the four-digit code, the do-not-share line and the site address, in three lines', () => {
  const text = otpSmsText('4821');
  assert.equal(text, 'رمز التحقق الخاص بك هو: 4821\nلا تشارك الرمز مع شخص آخر\ntrbhh.sa');
  assert.equal(text.split('\n').length, 3);
  assert.ok(!text.includes('aykdmh'));
});
