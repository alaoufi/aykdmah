// AYK-566: the SQL side of the one way to search gives the same result as the JavaScript side, on a real
// PostgreSQL. Creates and drops only its own randomly named localhost test database.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
if (process.env.AYK_SEARCH_FOLD_TEST !== '1') {
  test('search folding PostgreSQL integration (AYK_SEARCH_FOLD_TEST=1)', { skip: true }, () => {});
} else {
  const fc = require('fast-check');
  const { Client } = require('pg');
  const { foldSql, foldText, wordsCondition } = require('../utils/searchFold');
  const port = Number(process.env.AYK_TEST_PORT || 55432);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid localhost test port');
  const name = `ayk_test_searchfold_${crypto.randomBytes(10).toString('hex')}`;
  const connect = database => new Client({ host: '127.0.0.1', port, user: 'postgres', password: '', database, ssl: false });
  let db, created = false;
  const pg = sql => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
  test.before(async () => {
    const admin = connect('postgres'); await admin.connect();
    try { await admin.query(`CREATE DATABASE "${name}"`); created = true; } finally { await admin.end(); }
    db = connect(name); await db.connect();
    await db.query('CREATE TABLE people (id serial PRIMARY KEY, name text, job text)');
    for (const [n, j] of [['أحمد إبراهيم', 'فنّي كهرباء'], ['فاطمة آل علي', 'خيّاطة'], ['مصطفى', 'سبّاك'], ['Sara', 'مسؤولة مستشفى'], ['علی کریم', 'کهربائی'], ['خالد', 'نجار ٢٤ ساعة']]) {
      await db.query('INSERT INTO people (name, job) VALUES ($1, $2)', [n, j]);
    }
  });
  test.after(async () => {
    if (db) await db.end();
    if (created) { const admin = connect('postgres'); await admin.connect(); try { await admin.query(`DROP DATABASE "${name}"`); } finally { await admin.end(); } }
  });

  test('SQL folding equals JavaScript folding for generated texts', async () => {
    const letters = 'ابتثجحخدذرزسشصضطظعغفقكلمنهويءأإآٱةىؤئکیھہ٠١٢٣٤٥٦٧٨٩۰۱۲۳ABCxyz 0123\u064B\u064E\u0651\u0652\u0640\u0670';
    const text = fc.array(fc.constantFrom(...Array.from(letters)), { maxLength: 40 }).map(chars => chars.join(''));
    await fc.assert(fc.asyncProperty(text, async (value) => {
      const { rows } = await db.query(`SELECT ${foldSql('$1::text')} AS folded`, [value]);
      assert.equal(rows[0].folded, foldText(value));
    }), { numRuns: 300 });
  });

  test('a search finds the row whatever way the letters were typed', async () => {
    const find = async (typed) => {
      const found = wordsCondition(typed, ['name', 'job']);
      return (await db.query(pg(`SELECT name FROM people WHERE ${found.sql} ORDER BY id`), found.params)).rows.map(row => row.name);
    };
    assert.deepEqual(await find('احمد ابراهيم'), ['أحمد إبراهيم']);
    assert.deepEqual(await find('إبراهيم أحمد'), ['أحمد إبراهيم'], 'any order');
    assert.deepEqual(await find('فاطمه'), ['فاطمة آل علي']);
    assert.deepEqual(await find('مصطفي'), ['مصطفى']);
    assert.deepEqual(await find('الكهرباء'), ['أحمد إبراهيم', 'علی کریم'], '«ال» is optional, and the Persian letters count');
    assert.deepEqual(await find('كهربائي'), ['علی کریم']);
    assert.deepEqual(await find('مسئوله مستشفي'), ['Sara']);
    assert.deepEqual(await find('خياطه'), ['فاطمة آل علي'], 'the shadda is ignored');
    assert.deepEqual(await find('sara'), ['Sara']);
    assert.deepEqual(await find('24'), ['خالد'], 'Arabic digits are digits');
    assert.deepEqual(await find('سباك نجار'), [], 'every word must be found');
    assert.deepEqual(await find("' OR 1=1 --"), []);
    assert.deepEqual(await find('%'), [], 'a typed % is a letter, not «anything»');
  });
}
