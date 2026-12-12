// AYK-555 (the owner: «تعديل المهنة لمقدم الخدمة من الإدارة، وفصل الاسم عن المهنة»): the administration edits a provider's professions; the
// provider's name is its own field at sign-up; the public page carries the professions apart from the name. Creates and drops only its own
// randomly named localhost test database.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
if (process.env.AYK_PROVIDER_NAME_TEST !== '1') {
  test('provider name and profession PostgreSQL integration (AYK_PROVIDER_NAME_TEST=1)', { skip: true }, () => {});
} else {
  const databaseName = `ayk_test_provname_${crypto.randomBytes(10).toString('hex')}`;
  const port = Number(process.env.AYK_TEST_PORT || 55432);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid localhost test port');
  Object.assign(process.env, {
    NODE_ENV: 'test', AUTO_MIGRATE: 'false', API_RATE_LIMIT: '10000', DB_HOST: '127.0.0.1',
    DB_PORT: String(port), DB_NAME: databaseName, DB_USER: 'postgres', DB_PASSWORD: '',
    DATABASE_URL: '', DIRECT_DATABASE_URL: '', DB_SSL: 'false',
    JWT_SECRET: crypto.randomBytes(48).toString('hex'), BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: '',
    PAYMENT_PROVIDER: '', WHATSAPP_PROVIDER: '', MAIL_HOST: '', GOOGLE_MAPS_API_KEY: '',
  });
  const { Client } = require('pg');
  const db = require('../config/database');
  const install = require('../services/installService');
  const jwt = require('../utils/jwt');
  const { providerName } = require('../utils/providerName');
  const connection = database => new Client({ host: '127.0.0.1', port, user: 'postgres', password: '', database, ssl: false });
  let server, base, created = false, client, provider, newcomer, manager, otherAdmin, plumbing, electricity, tap, wire, hidden;
  const token = user => jwt.sign({ id: Number(user.id), role: user.role, scope: user.role === 'admin' ? 'admin' : 'site', sv: 0 });
  async function fixture(role, fullName, permissions = []) {
    const result = await db.query('INSERT INTO users (full_name, username, password_hash, role, permissions) VALUES (?, ?, ?, ?, ?)',
      [fullName, `pn_${crypto.randomBytes(8).toString('hex')}`, 'not-a-login-password', role, JSON.stringify(permissions)]);
    return db.queryOne('SELECT * FROM users WHERE id = ?', [result.insertId]);
  }
  async function api(url, user, expected = 200, method = 'GET', body) {
    const response = await fetch(base + url, { method, body: body ? JSON.stringify(body) : undefined,
      headers: { ...(user ? { Authorization: `Bearer ${token(user)}`, 'X-Ayk-Scope': user.role === 'admin' ? 'admin' : 'site' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    const result = await response.json();
    assert.equal(response.status, expected, `${method} ${url}: ${JSON.stringify(result)}`);
    return result;
  }
  const category = async (ar, en) => (await db.query('INSERT INTO categories (name_ar, name_en, slug, is_active) VALUES (?, ?, ?, 1)', [ar, en, `pn-${crypto.randomBytes(5).toString('hex')}`])).insertId;
  const service = async (categoryId, ar, en, active = 1) => (await db.query('INSERT INTO services (category_id, name_ar, name_en, slug, is_active) VALUES (?, ?, ?, ?, ?)', [categoryId, ar, en, `pn-${crypto.randomBytes(5).toString('hex')}`, active])).insertId;

  test.before(async () => {
    const admin = connection('postgres'); await admin.connect();
    try { await admin.query(`CREATE DATABASE "${databaseName}"`); created = true; } finally { await admin.end(); }
    const setup = await install.setupFromEnv();
    assert.deepEqual(setup.migrations.flatMap(item => item.errors), []);
    client = await fixture('client', 'طالب تجريبي');
    provider = await fixture('provider', 'عضو 4711');
    newcomer = await fixture('client', 'عضو');
    manager = await fixture('admin', 'مدير المستخدمين', ['users.manage']);
    otherAdmin = await fixture('admin', 'مدير آخر', ['settings.manage']);
    const plumbingId = await category('السباكة', 'Plumbing');
    const electricityId = await category('الكهرباء', 'Electricity');
    plumbing = plumbingId; electricity = electricityId;
    tap = await service(plumbingId, 'تركيب صنبور', 'Tap fitting');
    wire = await service(electricityId, 'تمديد أسلاك', 'Wiring');
    hidden = await service(plumbingId, 'خدمة موقوفة', 'Stopped', 0);
    await db.query('INSERT INTO provider_profiles (user_id, business_name) VALUES (?, ?)', [provider.id, 'سباك محترف']);
    server = require('../app').listen(0); await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  test.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.getPool().end();
    if (created) { const admin = connection('postgres'); await admin.connect(); try { await admin.query(`DROP DATABASE "${databaseName}"`); } finally { await admin.end(); } }
  });

  test('the name shown is the person\'s own name; an old business name stands in only for an automatic «عضو» name', () => {
    assert.equal(providerName({ full_name: 'سعود المطيري', business_name: 'سباك محترف' }), 'سعود المطيري', 'the profession written as a business name is not the name');
    assert.equal(providerName({ full_name: 'عضو 4711', business_name: 'مؤسسة النور' }), 'مؤسسة النور');
    assert.equal(providerName({ full_name: 'عضو', business_name: '' }), 'عضو');
    assert.equal(providerName({ full_name: '  ', business_name: 'مؤسسة النور' }), 'مؤسسة النور');
    assert.equal(providerName({ full_name: 'Ali', business_name: null }), 'Ali');
  });

  test('the administration sets a provider\'s professions and services, and the public page lists them apart from the name', async () => {
    const url = `/users/${provider.id}/professions`;
    await api(url, null, 401, 'PUT', { service_ids: [tap] });
    await api(url, client, 403, 'PUT', { service_ids: [tap] });
    await api(url, otherAdmin, 403, 'PUT', { service_ids: [tap] });
    await api('/users/999999/professions', manager, 404, 'PUT', { service_ids: [tap] });
    await api(`/users/${client.id}/professions`, manager, 400, 'PUT', { service_ids: [tap] });
    for (const bad of [{}, { service_ids: [] }, { service_ids: 'x' }, { service_ids: [999999] }, { service_ids: [hidden] }, { service_ids: [tap, 0] }]) {
      await api(url, manager, 400, 'PUT', bad);
    }
    assert.equal((await db.queryOne('SELECT category_id FROM provider_profiles WHERE user_id = ?', [provider.id])).category_id, null, 'nothing changed by the refused requests');

    const saved = (await api(url, manager, 200, 'PUT', { service_ids: [tap, wire] })).data;
    assert.deepEqual(saved.professions.map(p => p.name).sort(), ['السباكة', 'الكهرباء'].sort());
    assert.deepEqual(saved.professions.find(p => p.name === 'السباكة').services.map(s => s.name), ['تركيب صنبور']);
    const row = await db.queryOne('SELECT category_id, service_ids FROM provider_profiles WHERE user_id = ?', [provider.id]);
    assert.equal(Number(row.category_id), plumbing, 'the first service sets the main profession');
    assert.deepEqual([...row.service_ids].map(Number), [tap, wire]);
    assert.ok(await db.queryOne("SELECT id FROM activity_logs WHERE user_id = ? AND action = 'user_professions_update' AND entity_id = ?", [manager.id, provider.id]));

    const page = (await api(`/users/${provider.id}`, null)).data;
    assert.deepEqual(page.provider.professions.map(p => p.name_ar).sort(), ['السباكة', 'الكهرباء'].sort());
    assert.equal(page.user.full_name, 'عضو 4711', 'the name is its own field, the professions are not part of it');

    const replaced = (await api(url, manager, 200, 'PUT', { service_ids: [wire] })).data;
    assert.deepEqual(replaced.professions.map(p => p.name), ['الكهرباء'], 'what was chosen before is replaced');
    assert.deepEqual((await api(`/users/${provider.id}`, null)).data.provider.professions.map(p => p.name_ar), ['الكهرباء']);

    const list = (await api('/admin/providers', manager)).data;
    const mine = (Array.isArray(list) ? list : list.items || []).find(item => Number(item.id) === Number(provider.id));
    assert.deepEqual(mine?.professions?.professions?.map(p => p.name), ['الكهرباء'], 'the administration\'s providers list shows the profession on its own');
  });

  test('a provider signs up with the name and the profession as separate fields', async () => {
    // a name that is too short is refused and the account is untouched
    await api('/users/me/role', newcomer, 400, 'PUT', { role: 'provider', quick: true, full_name: 'س', service_ids: [tap] });
    assert.equal((await db.queryOne('SELECT role, full_name FROM users WHERE id = ?', [newcomer.id])).role, 'client');
    await api('/users/me/role', newcomer, 400, 'PUT', { role: 'provider', quick: true, full_name: 'x'.repeat(151), service_ids: [tap] });
    await api('/users/me/role', newcomer, 400, 'PUT', { role: 'provider', quick: true, full_name: 42, service_ids: [tap] });

    await api('/users/me/role', newcomer, 200, 'PUT', { role: 'provider', quick: true, full_name: '  سعود المطيري  ', service_ids: [tap] });
    const after = await db.queryOne('SELECT role, full_name FROM users WHERE id = ?', [newcomer.id]);
    assert.deepEqual([after.role, after.full_name], ['provider', 'سعود المطيري']);
    const profile = await db.queryOne('SELECT category_id, service_ids FROM provider_profiles WHERE user_id = ?', [newcomer.id]);
    assert.equal(Number(profile.category_id), plumbing);
    assert.deepEqual([...profile.service_ids].map(Number), [tap]);
  });

  test('an older page that sends no name still becomes a provider, the name unchanged', async () => {
    const older = await fixture('client', 'عضو 9001');
    await api('/users/me/role', older, 200, 'PUT', { role: 'provider', quick: true, service_ids: [wire] });
    const row = await db.queryOne('SELECT role, full_name FROM users WHERE id = ?', [older.id]);
    assert.deepEqual([row.role, row.full_name], ['provider', 'عضو 9001']);
  });
}
