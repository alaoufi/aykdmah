const test = require('node:test');
const assert = require('node:assert/strict');
const dv = require('../services/domainVerification');

// AYK-532: the three forms the administrator may paste, and nothing else.
const TOKEN = 'abcDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
test('the token is taken from the whole tag, the DNS form and the bare token', () => {
  assert.equal(dv.extractToken(`<meta name="domain-verification" content="${TOKEN}">`), TOKEN);
  assert.equal(dv.extractToken(`<meta name="domain-verification" content="${TOKEN}" />`), TOKEN);
  assert.equal(dv.extractToken(`<meta content='${TOKEN}' name='domain-verification'>`), TOKEN, 'any quotes, any attribute order');
  assert.equal(dv.extractToken(`  domain-verification=${TOKEN}  `), TOKEN);
  assert.equal(dv.extractToken(`Domain-Verification = ${TOKEN}`), TOKEN);
  assert.equal(dv.extractToken(TOKEN), TOKEN);
  assert.equal(dv.extractToken('  '), '', 'empty means remove');
  assert.equal(dv.extractToken(null), '');
});

test('anything else is refused with the owner\'s message, injection attempts included', () => {
  const bad = ['short', 'a'.repeat(201), 'abc def ghi jkl', `${TOKEN}"><script>alert(1)</script>`, `<meta name="domain-verification" content="${TOKEN}"><script>x</script>`,
    `<script>alert(1)</script>`, `<meta name="robots" content="${TOKEN}">`, `<meta name="domain-verification" content="">`, `<meta name="domain-verification" content="${TOKEN}"" onload="x">`,
    `domain-verification=${TOKEN}<b>`, 'مفتاح-عربي-طويل-جدًا-للاختبار', `${TOKEN}\n<meta name="x">`, '<>'];
  for (const input of bad) assert.throws(() => dv.extractToken(input), { message: dv.INVALID }, input);
});

test('the tag goes into the head once: the administrator\'s token and the fixed one, never repeated, never double', () => {
  const html = '<html><head><title>x</title></head><body></body></html>';
  const out = dv.inject(html, TOKEN);
  assert.equal((out.match(/name="domain-verification"/g) || []).length, 1 + dv.FIXED_TOKENS.length);
  assert.ok(out.includes(`<meta name="domain-verification" content="${TOKEN}">`));
  assert.equal(dv.inject(out, TOKEN), out, 'injecting again changes nothing');
  const withFixed = `<html><head>${dv.FIXED_TOKENS.map(t => `<meta name="domain-verification" content="${t}">`).join('')}</head></html>`;
  assert.equal((dv.inject(withFixed, dv.FIXED_TOKENS[0]).match(/name="domain-verification"/g) || []).length, dv.FIXED_TOKENS.length, 'tokens the page already has are not repeated');
  assert.ok(dv.FIXED_TOKENS.every(t => dv.inject(html, '').includes(t)), 'without an administrator token the fixed ones still show');
  assert.ok(dv.FIXED_TOKENS.includes('029acd849e9b54ac1f5ce41f4ea625bd0708b9d855aec78b1776831e24609efc'), 'the second code the owner sent');
  assert.equal(dv.inject('<html>no head</html>', TOKEN), '<html>no head</html>');
});
