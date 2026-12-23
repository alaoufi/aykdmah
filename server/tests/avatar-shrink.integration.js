// AYK-568: the saved profile photos made smaller from the admin area. Creates and drops only its own randomly named
// localhost test database.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
if (process.env.AYK_AVATAR_SHRINK_TEST !== '1') {
  test('avatar shrink PostgreSQL integration (AYK_AVATAR_SHRINK_TEST=1)', { skip: true }, () => {});
} else {
  const databaseName = `ayk_test_avatars_${crypto.randomBytes(10).toString('hex')}`;
  const port = Number(process.env.AYK_TEST_PORT || 55432);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid localhost test port');
  Object.assign(process.env, {
    NODE_ENV: 'test', AUTO_MIGRATE: 'false', API_RATE_LIMIT: '10000', DB_HOST: '127.0.0.1',
    DB_PORT: String(port), DB_NAME: databaseName, DB_USER: 'postgres', DB_PASSWORD: '',
    DATABASE_URL: '', DIRECT_DATABASE_URL: '', DB_SSL: 'false', R2_MEDIA_BUCKET: '',
    JWT_SECRET: crypto.randomBytes(48).toString('hex'), BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: '',
    PAYMENT_PROVIDER: '', WHATSAPP_PROVIDER: '', MAIL_HOST: '', GOOGLE_MAPS_API_KEY: '',
  });
  const { Client } = require('pg');
  const db = require('../config/database');
  const install = require('../services/installService');
  const jwt = require('../utils/jwt');
  const connection = database => new Client({ host: '127.0.0.1', port, user: 'postgres', password: '', database, ssl: false });
  // a real 1×1 JPEG (passes the image checks), and a «large photo» stored as it was before AYK-567
  const SMALL_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  let server, base, created = false, editor, otherAdmin, member, untouched, largeUrl;
  const token = user => jwt.sign({ id: Number(user.id), role: user.role, scope: user.role === 'admin' ? 'admin' : 'site', sv: 0 });
  async function fixture(role, permissions = []) {
    const result = await db.query('INSERT INTO users (full_name, username, password_hash, role, permissions) VALUES (?, ?, ?, ?, ?)',
      [`Avatar fixture ${role}`, `av_${crypto.randomBytes(8).toString('hex')}`, 'not-a-login-password', role, JSON.stringify(permissions)]);
    return db.queryOne('SELECT * FROM users WHERE id = ?', [result.insertId]);
  }
  async function bigPhoto(user) {
    const id = crypto.randomUUID();
    const data = Buffer.concat([SMALL_JPEG, crypto.randomBytes(600 * 1024)]);
    await db.query('INSERT INTO uploaded_media (id, owner_id, scope, scope_id, filename, mime, size, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, user.id, 'avatars', user.id, 'camera.jpg', 'image/jpeg', data.length, data]);
    await db.query('UPDATE users SET avatar = ? WHERE id = ?', [`/api/media/${id}`, user.id]);
    return `/api/media/${id}`;
  }
  async function call(url, user, { method = 'GET', form, expected = 200 } = {}) {
    const response = await fetch(base + url, { method, body: form, headers: user ? { Authorization: `Bearer ${token(user)}`, 'X-Ayk-Scope': user.role === 'admin' ? 'admin' : 'site' } : {} });
    const body = await response.json();
    assert.equal(response.status, expected, `${method} ${url}: ${JSON.stringify(body)}`);
    return body;
  }
  const photoForm = (buffer, expected) => {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: 'image/jpeg' }), 'photo.jpg');
    if (expected !== undefined) form.append('expected', expected);
    return form;
  };
  test.before(async () => {
    const admin = connection('postgres'); await admin.connect();
    try { await admin.query(`CREATE DATABASE "${databaseName}"`); created = true; } finally { await admin.end(); }
    const setup = await install.setupFromEnv();
    assert.deepEqual(setup.migrations.flatMap(item => item.errors), []);
    editor = await fixture('admin', ['users.manage']);
    otherAdmin = await fixture('admin', ['settings.manage']);
    member = await fixture('provider');
    untouched = await fixture('provider');
    largeUrl = await bigPhoto(member);
    await bigPhoto(untouched);
    server = require('../app').listen(0); await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  test.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.getPool().end();
    if (created) { const admin = connection('postgres'); await admin.connect(); try { await admin.query(`DROP DATABASE "${databaseName}"`); } finally { await admin.end(); } }
  });

  test('only an administrator with the users permission sees and replaces the large photos', async () => {
    await call('/admin/avatars/large', null, { expected: 401 });
    await call('/admin/avatars/large', member, { expected: 403 });
    await call('/admin/avatars/large', otherAdmin, { expected: 403 });
    const list = (await call('/admin/avatars/large', editor)).data;
    assert.equal(list.count, 2);
    assert.ok(list.rows.some(row => Number(row.user_id) === Number(member.id) && row.avatar === largeUrl));
    await call(`/admin/avatars/${member.id}`, otherAdmin, { method: 'POST', form: photoForm(SMALL_JPEG, largeUrl), expected: 403 });
  });

  test('a smaller copy replaces the photo, the old file is kept, and the change is logged', async () => {
    const done = (await call(`/admin/avatars/${member.id}`, editor, { method: 'POST', form: photoForm(SMALL_JPEG, largeUrl) })).data;
    assert.notEqual(done.avatar, largeUrl);
    assert.equal((await db.queryOne('SELECT avatar FROM users WHERE id = ?', [member.id])).avatar, done.avatar);
    const oldId = largeUrl.split('/').pop();
    assert.ok(await db.queryOne('SELECT id FROM uploaded_media WHERE id = ?', [oldId]), 'the old file is not deleted');
    const fresh = await db.queryOne('SELECT size, owner_id, scope FROM uploaded_media WHERE id = ?', [done.avatar.split('/').pop()]);
    assert.equal(Number(fresh.size), SMALL_JPEG.length);
    assert.equal(Number(fresh.owner_id), Number(member.id));
    assert.equal(fresh.scope, 'avatars');
    assert.ok(await db.queryOne("SELECT id FROM activity_logs WHERE user_id = ? AND action = 'avatar_shrink' AND entity_id = ?", [editor.id, member.id]));
    const left = (await call('/admin/avatars/large', editor)).data;
    assert.equal(left.count, 1, 'only the other account is left');
    assert.equal((await fetch(base.replace('/api', '') + done.avatar)).status, 200, 'the new photo is served');
  });

  test('nothing is replaced when the member changed the photo meanwhile, or when the copy is not smaller', async () => {
    const current = (await db.queryOne('SELECT avatar FROM users WHERE id = ?', [untouched.id])).avatar;
    await call(`/admin/avatars/${untouched.id}`, editor, { method: 'POST', form: photoForm(SMALL_JPEG, '/api/media/someone-else'), expected: 409 });
    await call(`/admin/avatars/${untouched.id}`, editor, { method: 'POST', form: photoForm(SMALL_JPEG), expected: 409 });
    const tooBig = Buffer.concat([SMALL_JPEG, crypto.randomBytes(250 * 1024)]);
    await call(`/admin/avatars/${untouched.id}`, editor, { method: 'POST', form: photoForm(tooBig, current), expected: 422 });
    await call('/admin/avatars/999999', editor, { method: 'POST', form: photoForm(SMALL_JPEG, current), expected: 404 });
    await call('/admin/avatars/abc', editor, { method: 'POST', form: photoForm(SMALL_JPEG, current), expected: 400 });
    assert.equal((await db.queryOne('SELECT avatar FROM users WHERE id = ?', [untouched.id])).avatar, current);
  });
}
