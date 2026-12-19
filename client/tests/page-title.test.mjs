// AYK-572: the tab title names the open page by its heading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { headingTitle } from '../src/utils/pageTitle.js';

test('heading with emoji becomes «heading — brand»', () => {
  assert.equal(headingTitle('📨  طلبات في منطقتك ', 'أي خدمة'), 'طلبات في منطقتك — أي خدمة');
  assert.equal(headingTitle('👷 Service providers in your area', 'Ay Khidma'), 'Service providers in your area — Ay Khidma');
});

test('no heading, or a heading that is the brand, gives nothing (the default title stays)', () => {
  assert.equal(headingTitle('', 'أي خدمة'), null);
  assert.equal(headingTitle('  💬 ', 'أي خدمة'), null);
  assert.equal(headingTitle('أي خدمة', 'أي خدمة'), null);
});
