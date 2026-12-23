// AYK-566 (the owner: «محرك البحث … فعال وقوي، تجاوز المتشابهة مثل ة/ه، أ/ا/آ/إ، ي/ى وهكذا»): the one way to search.
// The server (utils/searchFold.js) and the site (client/src/utils/searchText.js) must fold a text identically.
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { foldText, searchWords, wordsCondition, searchCondition } = require('../utils/searchFold');
const site = () => import('../../client/src/utils/searchText.js');

const SAME = [
  ['فاطمة', 'فاطمه'], ['مدرسة', 'مدرسه'], ['أحمد', 'احمد'], ['إبراهيم', 'ابراهيم'], ['آمنة', 'امنه'], ['ٱلرحمن', 'الرحمن'],
  ['مستشفى', 'مستشفي'], ['على', 'علي'], ['مسؤول', 'مسوول'], ['مسؤول', 'مسئول'], ['كهربائي', 'كهربايي'], ['كهربائي', 'كهربائى'], ['ممتااااز', 'ممتاز'], ['مُكَيِّفات', 'مكيفات'], ['كهـــرباء', 'كهرباء'], ['كهرباء', 'كهربا'], ['مساء', 'مسا'],
  ['کهرباء', 'كهرباء'], ['علی', 'علي'], ['ھاتف', 'هاتف'], ['٠٥٥١٢٣٤٥٦٧', '0551234567'], ['۰۵۵۱۲۳', '055123'], ['Plumber', 'plumber'], ['ﻛﻬﺮﺑﺎء', 'كهرباء'],
];

test('the letters people write differently are the same letter', async () => {
  const { foldSearch } = await site();
  for (const [typed, stored] of SAME) {
    assert.equal(foldText(typed), foldText(stored), `${typed} = ${stored} on the server`);
    assert.equal(foldSearch(typed), foldSearch(stored), `${typed} = ${stored} on the site`);
  }
  assert.notEqual(foldText('سباك'), foldText('نجار'));
});

test('the server and the site fold any text identically', async () => {
  const { foldSearch } = await site();
  const letters = 'ابتثجحخدذرزسشصضطظعغفقكلمنهويءأإآٱةىؤئکیھہ٠١٢٣٤٥٦٧٨٩۰۱۲۳ABCxyz 0123\u064B\u064E\u0651\u0652\u0640\u0670';
  const text = fc.array(fc.constantFrom(...Array.from(letters)), { maxLength: 40 }).map(chars => chars.join(''));
  fc.assert(fc.property(text, (value) => {
    assert.equal(foldText(value).trim(), foldSearch(value));
    assert.equal(foldText(foldText(value)), foldText(value), 'folding twice changes nothing');
    assert.ok(!/[أإآٱةىؤئکیھہء٠-٩۰-۹\u064B-\u065F\u0670\u0640]|([^0-9])\1/.test(foldText(value)));
  }), { numRuns: 2000 });
});

test('every typed word must be found, in any order, and «ال» is optional', async () => {
  const { matchesSearch } = await site();
  assert.ok(matchesSearch('الكهرباء', 'فني كهرباء منازل'));
  assert.ok(matchesSearch('كهربا فنى', 'فني كهرباء منازل'));
  assert.ok(matchesSearch('سباكه الرياض', ['سباكة', 'حي الملز في الرياض']));
  assert.ok(matchesSearch('', 'anything'));
  assert.ok(!matchesSearch('نجار', 'سباك'));
  assert.ok(!matchesSearch('سباك جدة', 'سباك في الرياض'));
  assert.deepEqual(searchWords('الكهرباء  والسباكة'), [['الكهربا', 'كهربا'], ['والسباكه']]);
  assert.equal(foldText('100 ريال 0555'), '100 ريال 0555', 'digits are kept as typed');
  assert.ok(matchesSearch('كهرباء', 'كهربائي منازل'), 'the lone hamza is ignored');
  assert.deepEqual(searchWords('الى'), [['الي']], 'a short word keeps its «ال»');
});

test('the SQL condition asks for every word and treats % and _ as letters', () => {
  const two = wordsCondition('فنى كهربا', ['a.name', 'b.name']);
  assert.equal((two.sql.match(/ AND /g) || []).length, 1);
  assert.deepEqual(two.params, ['%فني%', '%فني%', '%كهربا%', '%كهربا%']);
  assert.deepEqual(wordsCondition('50%_', ['a']).params, ['%50\\%\\_%']);
  assert.equal(wordsCondition('   ', ['a']), null);
  assert.ok(!two.sql.includes('فني'), 'what was typed is never inside the SQL');
  const phone = searchCondition('٠٥٥١٢٣٤٥٦٧', { columns: ['u.full_name'], phone: 'u.phone' });
  assert.ok(phone.params.includes('%551234567%'));
});
