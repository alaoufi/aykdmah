import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// AYK-466 (the owner: «يُضاف على الكود إثبات ملكية، ويبقى دائمًا»): the ownership tag must never be
// dropped from the page head by a later change.
test('the domain-verification tag stays in the page head', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes('<meta name="domain-verification" content="19e126edde9457ce741a3d0d04c4d79e336663d78c0ca2fffbaacc9e30f218fc">'));
  // AYK-533: the second code the owner sent (2026-12-02).
  assert.ok(head.includes('<meta name="domain-verification" content="029acd849e9b54ac1f5ce41f4ea625bd0708b9d855aec78b1776831e24609efc">'));
});
