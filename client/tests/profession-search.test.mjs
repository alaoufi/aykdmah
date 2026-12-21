// AYK-576: the home search finds professions however they are written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findProfessions } from '../src/utils/professionSearch.js';

const categories = [
  { id: 1, name_ar: 'سباكة', name_en: 'Plumbing', sort_order: 1 },
  { id: 2, name_ar: 'كهرباء', name_en: 'Electrical', sort_order: 2 },
  { id: 3, name_ar: 'غسيل الأحواش', name_en: 'Yard cleaning', name_translations: { ur: 'صحن کی صفائی' }, sort_order: 3 },
];
const services = [{ id: 10, category_id: 1, name_ar: 'تسليك مجاري' }, { id: 11, category_id: 2, name_ar: 'تركيب إنارة' }];
const ids = (q) => findProfessions(q, categories, services).map(c => c.id);

test('ة/ه, أ/ا, the hamza and typos of letters typed twice are the same', () => {
  assert.deepEqual(ids('سباكه'), [1]);
  assert.deepEqual(ids('سباك'), [1]);
  assert.deepEqual(ids('كهربا'), [2]);
  assert.deepEqual(ids('غسيل الاحواش'), [3]);
  assert.deepEqual(ids('الأحواش'), [3]);
});

test('other languages and the services of a profession find it', () => {
  assert.deepEqual(ids('plumb'), [1]);
  assert.deepEqual(ids('صحن'), [3]);
  assert.deepEqual(ids('مجاري'), [1]);
  assert.deepEqual(ids('اناره'), [2]);
});

test('nothing typed or nothing found gives nothing', () => {
  assert.deepEqual(ids('   '), []);
  assert.deepEqual(ids('نجارة'), []);
});
