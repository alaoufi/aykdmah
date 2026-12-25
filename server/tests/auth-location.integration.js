// Run only against a newly created, disposable localhost database. The random
// suffix prevents reuse or deletion of any database that existed before this run.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const databasePrefix = process.env.AYK_AUTH_LOCATION_TEST_DB;

if (!databasePrefix) {
  test('auth/location integration (set AYK_AUTH_LOCATION_TEST_DB)', { skip: true }, () => {});
} else {
  if (!/^ayk_test_authlocation[a-z0-9_]{0,18}$/.test(databasePrefix)) {
    throw new Error('Use a disposable ayk_test_authlocation* database prefix.');
  }
  const databaseName = `${databasePrefix}_${crypto.randomBytes(8).toString('hex')}`;
  const port = Number(process.env.AYK_TEST_PORT || '5432');
  Object.assign(process.env, {
    NODE_ENV: 'test', AUTO_MIGRATE: 'false',
    DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_NAME: databaseName,
    DB_USER: 'postgres', DB_PASSWORD: '', DATABASE_URL: '', DIRECT_DATABASE_URL: '',
    DB_SSL: 'false', MAIL_HOST: '', WHATSAPP_PROVIDER: '', PAYMENT_PROVIDER: '',
    BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: '',
    JWT_SECRET: crypto.randomBytes(48).toString('hex'),
  });
  const { Client } = require('pg');
  const db = require('../config/database');
  const install = require('../services/installService');
  const { comparePassword } = require('../utils/hash');
  let server, base, createdDatabase = false;
  const maintenanceClient = () => new Client({
    host: '127.0.0.1', port, user: 'postgres', password: '',
    database: 'postgres', ssl: false, connectionTimeoutMillis: 15000,
  });

  async function api(path, { token, body, method = 'GET', expected = 200 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    assert.equal(response.status, expected, result.message);
    return result.data;
  }

  test.before(async () => {
    const admin = maintenanceClient();
    await admin.connect();
    try {
      // databaseName is generated above from validated ASCII characters only.
      await admin.query(`CREATE DATABASE "${databaseName}"`);
      createdDatabase = true;
    } finally { await admin.end(); }
    const result = await install.setupFromEnv();
    assert.equal(result.migrations.flatMap(migration => migration.errors).length, 0);
    server = require('../app').listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });

  test.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.getPool().end();
    if (createdDatabase) {
      const admin = maintenanceClient();
      await admin.connect();
      try { await admin.query(`DROP DATABASE "${databaseName}"`); }
      finally { await admin.end(); }
    }
  });

  test.beforeEach(async () => {
    // Each case has its own auth-attempt budget in this disposable database.
    await db.query('DELETE FROM auth_rate_limits');
  });

  const password = 'LocalLocationVerification-2026';
  const identity = () => `local_profile_${crypto.randomBytes(6).toString('hex')}`;
  const register = (body) => api('/auth/register', { method: 'POST', expected: 201, body: {
    full_name: 'اختبار محلي للموقع', username: identity(), password, role: 'client', ...body,
  } });
  const registrationAttempt = async body => {
    const response = await fetch(`${base}/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'محاولة تسجيل محلية', password, role: 'client', ...body }),
    });
    return { status: response.status, result: await response.json() };
  };

  const savedProviderLocation = userId => db.queryOne(
    'SELECT location_mode, fixed_latitude, fixed_longitude, fixed_address FROM provider_profiles WHERE user_id = ?',
    [userId],
  );

  const serviceSelection = async () => {
    const category = await db.queryOne(`SELECT c.id FROM categories c JOIN services s ON s.category_id = c.id
      WHERE c.is_active = 1 AND c.deleted_at IS NULL AND s.is_active = 1 AND s.deleted_at IS NULL
      GROUP BY c.id HAVING COUNT(s.id) >= 2 ORDER BY c.id LIMIT 1`);
    const services = await db.query('SELECT id FROM services WHERE category_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 2', [category.id]);
    const district = await db.queryOne('SELECT id FROM districts WHERE city_id = 9 AND is_active = 1 ORDER BY id LIMIT 1');
    return { category_id: Number(category.id), service_ids: services.map(row => Number(row.id)), district_id: Number(district.id) };
  };
  const phoneIdentity = () => `05${crypto.randomInt(10000000, 99999999)}`;

  test('phone-only provider onboarding saves multiple services atomically and signs in without an email or username', async () => {
    const selection = await serviceSelection();
    const phone = phoneIdentity();
    const session = await register({ role: 'provider', phone, ...selection,
      email: `${identity()}@example.test`, facebook_id: identity(), service_ids: [...selection.service_ids, selection.service_ids[0]],
    });
    for (const data of [session, await api('/auth/login', { method: 'POST', body: { identifier: phone, password } }),
      await api('/auth/me', { token: session.token })]) {
      assert.equal(data.user.phone, phone);
      for (const field of ['username', 'email', 'facebook_id']) assert.equal(data.user[field], null);
    }
    const profile = await db.queryOne('SELECT category_id, service_ids FROM provider_profiles WHERE user_id = ?', [session.user.id]);
    assert.equal(Number(profile.category_id), selection.category_id);
    assert.deepEqual(profile.service_ids, selection.service_ids);
    const account = await db.queryOne('SELECT phone_verified_at, is_verified FROM users WHERE id = ?', [session.user.id]);
    assert.equal(account.phone_verified_at, null, 'Saving a phone is not proof of phone ownership');
    assert.equal(Number(account.is_verified), 0);
  });

  test('provider onboarding rejects missing phone, area, malformed IDs and services outside the active profession before creating an account', async () => {
    const selection = await serviceSelection();
    const other = await db.queryOne('SELECT s.id FROM services s JOIN categories c ON c.id = s.category_id WHERE s.category_id <> ? AND s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL LIMIT 1', [selection.category_id]);
    const inactive = (await db.getPool().query("INSERT INTO services(category_id,name_ar,slug,is_active) VALUES ($1,'خدمة غير نشطة',$2,0) RETURNING id", [selection.category_id, identity()])).rows[0];
    const deleted = (await db.getPool().query("INSERT INTO services(category_id,name_ar,slug,is_active,deleted_at) VALUES ($1,'خدمة محذوفة',$2,1,CURRENT_TIMESTAMP) RETURNING id", [selection.category_id, identity()])).rows[0];
    const inactiveCategory = (await db.getPool().query("INSERT INTO categories(name_ar,slug,is_active) VALUES ('مهنة غير نشطة',$1,0) RETURNING id", [identity()])).rows[0];
    const cases = [
      { phone: undefined }, { phone: '+' }, { phone: '123' }, { phone: '+1234567890123456' },
      { district_id: undefined }, { district_id: undefined, city_id: 9 },
      { category_id: null }, { category_id: true }, { category_id: [selection.category_id] }, { category_id: {} },
      { category_id: Number(inactiveCategory.id) }, { category_id: 99999999 }, { category_id: 2147483648 },
      { service_ids: [] }, { service_ids: null }, { service_ids: '1' }, { service_ids: [true] },
      { service_ids: [[selection.service_ids[0]]] }, { service_ids: [99999999] }, { service_ids: [2147483648] },
      { service_ids: [Number(other.id)] }, { service_ids: [Number(inactive.id)] }, { service_ids: [Number(deleted.id)] },
      { service_ids: Array(51).fill(selection.service_ids[0]) },
    ];
    for (const invalid of cases) {
      const before = await db.queryOne('SELECT COUNT(*)::int AS count FROM users');
      const attempt = await registrationAttempt({ role: 'provider', phone: phoneIdentity(), ...selection, ...invalid });
      assert.ok(attempt.status >= 400 && attempt.status < 500, JSON.stringify({ invalid, status: attempt.status }));
      assert.equal((await db.queryOne('SELECT COUNT(*)::int AS count FROM users')).count, before.count);
    }
  });

  test('provider profession editing resets old services and validates replacements without mutating rejected profiles', async () => {
    const selection = await serviceSelection();
    const session = await register({ role: 'provider', phone: phoneIdentity(), ...selection });
    const other = await db.queryOne('SELECT s.id, s.category_id FROM services s JOIN categories c ON c.id = s.category_id WHERE s.category_id <> ? AND s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL LIMIT 1', [selection.category_id]);
    let saved = await api('/users/me/provider', { method: 'PUT', token: session.token, body: { category_id: Number(other.category_id) } });
    assert.deepEqual(saved.service_ids, []);
    saved = await api('/users/me/provider', { method: 'PUT', token: session.token, body: { service_ids: [String(other.id), Number(other.id)] } });
    assert.deepEqual(saved.service_ids, [Number(other.id)]);
    for (const body of [{ service_ids: selection.service_ids }, { service_ids: [true] }, { category_id: true }, { category_id: [other.category_id] }]) {
      await api('/users/me/provider', { method: 'PUT', token: session.token, body, expected: 400 });
      const current = await api('/auth/me', { token: session.token });
      assert.equal(Number(current.provider.category_id), Number(other.category_id));
      assert.deepEqual(current.provider.service_ids, [Number(other.id)]);
    }
  });

  test('new phone onboarding reports a duplicate phone field and client signups cannot set provider services', async () => {
    const selection = await serviceSelection();
    const phone = phoneIdentity();
    await register({ role: 'provider', phone, ...selection });
    const duplicate = await registrationAttempt({ role: 'provider', phone: ` ${phone.slice(0, 3)} ${phone.slice(3)} `, ...selection });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.result.errors.map(item => item.field), ['phone']);
    const client = await register({ ...selection, service_ids: [true], category_id: {}, phone: phoneIdentity() });
    assert.equal(client.user.role, 'client');
    assert.equal((await api('/auth/me', { token: client.token })).provider, null);
    assert.equal(await db.queryOne('SELECT user_id FROM provider_profiles WHERE user_id = ?', [client.user.id]), null);
  });

  test('both roles return saved hierarchy and coordinates through registration, login and refresh', async () => {
    const [district] = await api('/districts?city_id=9');
    for (const role of ['client', 'provider']) {
      const username = identity();
      const session = await register({ role, username, district_id: district.id, latitude: 26.35, longitude: 43.97 });
      for (const data of [session, await api('/auth/login', { method: 'POST', body: { identifier: username, password } }),
        await api('/auth/me', { token: session.token })]) {
        const user = data.user;
        assert.equal(Number(user.country_id), 1);
        assert.equal(Number(user.region_id), 4);
        assert.equal(Number(user.governorate_id), 46);
        assert.equal(Number(user.city_id), 9);
        assert.equal(Number(user.district_id), Number(district.id));
        assert.equal(user.city_name_ar, 'بريدة');
        assert.ok(user.city_name_en && user.region_name_ar && user.country_name_ar && user.district_name_ar);
        assert.equal(Number(user.latitude), 26.35);
        assert.equal(Number(user.longitude), 43.97);
        assert.equal(user.password_hash, undefined);
      }
    }
  });

  test('profile edits preserve unchanged GPS and save/derive hierarchy while rejecting inconsistent IDs', async () => {
    const [district] = await api('/districts?city_id=9');
    const [unaizahDistrict] = await api('/districts?city_id=16');
    const session = await register({ city_id: 9, district_id: district.id, latitude: 26.35, longitude: 43.97, phone: '0501111111' });
    const token = session.token;
    let saved = await api('/users/me', { token, method: 'PUT', body: { full_name: 'اسم جديد للاختبار' } });
    assert.equal(Number(saved.latitude), 26.35);
    assert.equal(Number(saved.district_id), Number(district.id));
    await api('/users/me', { token, method: 'PUT', expected: 400, body: { city_id: 9, district_id: unaizahDistrict.id } });
    await api('/users/me', { token, method: 'PUT', expected: 400, body: { region_id: 1, city_id: 9 } });
    // AYK-360: with the address optional this account is complete, so a move to another city
    // without its new point is refused instead of leaving the account without a point.
    // AYK-375: the point is optional, so a move without one is saved (the old point is cleared).
    const moved = await api('/users/me', { token, method: 'PUT', body: { city_id: 16, district_id: unaizahDistrict.id } });
    assert.equal(moved.latitude, null);
    saved = await api('/users/me', { token, method: 'PUT', body: { city_id: 16, district_id: unaizahDistrict.id, latitude: 26.08, longitude: 43.99 } });
    assert.equal(Number(saved.region_id), 4);
    assert.equal(Number(saved.governorate_id), 47);
    assert.equal(Number(saved.latitude), 26.08);
    const qibah = (await api('/cities?region_id=4')).find(city => city.name_ar === 'قبة');
    const [qibahDistrict] = await api(`/districts?city_id=${qibah.id}`);
    saved = await api('/users/me', { token, method: 'PUT', body: { city_id: qibah.id, district_id: qibahDistrict?.id ?? null, latitude: 27.4, longitude: 44.33 } });
    assert.equal(saved.governorate_id, null);
    assert.equal(saved.district_id == null ? null : Number(saved.district_id), qibahDistrict ? Number(qibahDistrict.id) : null);
    assert.equal(Number(saved.region_id), 4);
    assert.equal(Number(saved.country_id), 1);
    const other = await register({ phone: '0502222222' });
    await api('/users/me', { token, method: 'PUT', expected: 409, body: { phone: '0502222222' } });
    assert.equal((await api('/auth/me', { token })).user.phone, '0501111111');
    assert.equal((await api('/auth/me', { token: other.token })).user.phone, '0502222222');
  });

  test('invalid or inactive geography and partial/out-of-range coordinates never create accounts', async () => {
    const invalids = [
      { region_id: 1, city_id: 9 }, { city_id: 999999999 },
      { latitude: 91, longitude: 43 }, { latitude: 26.3 },
      { latitude: true, longitude: 43 }, { city_id: true },
    ];
    for (const fields of invalids) {
      const username = identity();
      await api('/auth/register', { method: 'POST', expected: 400, body: { full_name: 'اختبار غير صالح', username, password, role: 'client', ...fields } });
      assert.equal(await db.queryOne('SELECT id FROM users WHERE username = ?', [username]), null);
    }
    const [district] = await api('/districts?city_id=9');
    await db.query('UPDATE districts SET is_active = 0 WHERE id = ?', [district.id]);
    await api('/auth/register', { method: 'POST', expected: 400, body: { full_name: 'اختبار حي معطل', username: identity(), password, role: 'client', district_id: district.id } });
    await db.query('UPDATE districts SET is_active = 1 WHERE id = ?', [district.id]);
  });

  test('provider registration saves fixed, mobile and both modes without publishing private GPS as a work location', async () => {
    const cases = [
      { fields: {}, mode: 'mobile', address: null },
      { fields: { location_mode: 'mobile', fixed_address: 'عنوان لا ينشر للتنقل' }, mode: 'mobile', address: null },
      { fields: { location_mode: 'fixed' }, mode: 'fixed', address: null },
      { fields: { location_mode: 'fixed', fixed_address: null }, mode: 'fixed', address: null },
      { fields: { location_mode: 'fixed', fixed_address: 'ع'.repeat(255) }, mode: 'fixed', address: 'ع'.repeat(255) },
      { fields: { location_mode: 'both', fixed_address: 'عنوان مقر الخدمة' }, mode: 'both', address: 'عنوان مقر الخدمة' },
      { fields: { location_mode: 'both', fixed_address: null }, mode: 'both', address: null },
    ];
    for (const { fields, mode, address } of cases) {
      const session = await register({ role: 'provider', latitude: 26.35, longitude: 43.97, ...fields });
      const refreshed = await api('/auth/me', { token: session.token });
      assert.equal(Number(refreshed.user.latitude), 26.35);
      assert.equal(Number(refreshed.user.longitude), 43.97);
      assert.equal(refreshed.provider.location_mode, mode);
      assert.equal(refreshed.provider.fixed_address, address);
      assert.equal(refreshed.provider.fixed_latitude, null);
      assert.equal(refreshed.provider.fixed_longitude, null);
      assert.deepEqual(await savedProviderLocation(session.user.id), {
        location_mode: mode, fixed_address: address, fixed_latitude: null, fixed_longitude: null,
      });
    }
  });

  test('provider registration saves the chosen service place for fixed and both, ignores it for mobile and rejects bad points', async () => {
    for (const location_mode of ['fixed', 'both']) {
      const session = await register({ role: 'provider', location_mode, fixed_latitude: 24.7136, fixed_longitude: 46.6753 });
      const saved = await savedProviderLocation(session.user.id);
      assert.equal(saved.location_mode, location_mode);
      assert.equal(Number(saved.fixed_latitude), 24.7136);
      assert.equal(Number(saved.fixed_longitude), 46.6753);
    }
    const mobile = await register({ role: 'provider', location_mode: 'mobile', fixed_latitude: 24.7136, fixed_longitude: 46.6753 });
    assert.deepEqual(await savedProviderLocation(mobile.user.id), {
      location_mode: 'mobile', fixed_address: null, fixed_latitude: null, fixed_longitude: null,
    });
    const invalids = [
      { fixed_latitude: 24.7 }, { fixed_longitude: 46.6 }, { fixed_latitude: 91, fixed_longitude: 46.6 },
      { fixed_latitude: 24.7, fixed_longitude: 181 }, { fixed_latitude: '', fixed_longitude: 46.6 },
      { fixed_latitude: true, fixed_longitude: 46.6 }, { fixed_latitude: 'abc', fixed_longitude: 46.6 },
    ];
    for (const fields of invalids) {
      const username = identity();
      const attempt = await registrationAttempt({ username, role: 'provider', location_mode: 'fixed', ...fields });
      assert.equal(attempt.status, 400, JSON.stringify(fields));
      assert.equal(await db.queryOne('SELECT id FROM users WHERE username = ?', [username]), null);
    }
  });

  test('invalid provider modes and addresses reject registration before creating any account or provider profile', async () => {
    const invalids = [
      ...['invalid', '', null, true, 1, [], {}].map(location_mode => ({ location_mode })),
      ...[true, 123, [], {}, 'ع'.repeat(256)].map(fixed_address => ({ location_mode: 'fixed', fixed_address })),
      { location_mode: 'both', fixed_address: 'ع'.repeat(256) },
      { location_mode: 'mobile', fixed_address: true },
      { fixed_address: 'ع'.repeat(256) },
    ];
    const countBefore = Number((await db.queryOne('SELECT COUNT(*) AS total FROM provider_profiles')).total);
    for (const fields of invalids) {
      const username = identity();
      const attempt = await registrationAttempt({ username, role: 'provider', ...fields });
      assert.equal(attempt.status, 400, JSON.stringify(fields));
      assert.equal(attempt.result.success, false);
      assert.equal(await db.queryOne('SELECT id FROM users WHERE username = ?', [username]), null);
    }
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS total FROM provider_profiles')).total), countBefore);
  });

  test('client registration ignores invalid provider-specific modes and work location fields', async () => {
    for (const location_mode of ['invalid', null, true, {}]) {
      const session = await register({
        role: 'client', location_mode, fixed_address: { invalid: true },
        fixed_latitude: 'invalid', fixed_longitude: true,
        latitude: 26.35, longitude: 43.97,
      });
      const refreshed = await api('/auth/me', { token: session.token });
      assert.equal(refreshed.user.role, 'client');
      assert.equal(Number(refreshed.user.latitude), 26.35);
      assert.equal(Number(refreshed.user.longitude), 43.97);
      assert.equal(refreshed.provider, null);
      assert.equal(await savedProviderLocation(session.user.id), null);
    }
  });

  test('fixed and both work locations survive unrelated edits and mode switches, while mobile clears every work location field', async () => {
    const session = await register({ role: 'provider', latitude: 0, longitude: 0 });
    const token = session.token;
    assert.equal(Number(session.user.latitude), 0);
    assert.equal(Number(session.user.longitude), 0);
    await api('/users/me/provider', { token, method: 'PUT', body: { location_mode: 'fixed', fixed_latitude: 26.2, fixed_longitude: 43.8, fixed_address: 'عنوان اختبار', business_name: 'اختبار خدمات' } });
    for (const location_mode of ['both', 'fixed', 'both']) {
      await api('/users/me/provider', { token, method: 'PUT', body: { location_mode } });
      await api('/users/me/provider', { token, method: 'PUT', body: { bio: 'نبذة جديدة' } });
      const profile = (await api('/auth/me', { token })).provider;
      assert.equal(profile.location_mode, location_mode);
      assert.equal(Number(profile.fixed_latitude), 26.2);
      assert.equal(Number(profile.fixed_longitude), 43.8);
      assert.equal(profile.fixed_address, 'عنوان اختبار');
    }
    const beforeInvalid = await savedProviderLocation(session.user.id);
    for (const body of [
      { location_mode: 'invalid' }, { location_mode: null }, { location_mode: true }, { location_mode: [] },
      { fixed_address: true }, { fixed_address: 'ع'.repeat(256) },
      { fixed_latitude: 100, fixed_longitude: 43.8 },
    ]) {
      await api('/users/me/provider', { token, method: 'PUT', expected: 400, body });
      assert.deepEqual(await savedProviderLocation(session.user.id), beforeInvalid);
    }
    await api('/users/me/provider', { token, method: 'PUT', body: { fixed_latitude: 0, fixed_longitude: 0, fixed_address: null } });
    let profile = (await api('/auth/me', { token })).provider;
    assert.equal(Number(profile.fixed_latitude), 0);
    assert.equal(Number(profile.fixed_longitude), 0);
    assert.equal(profile.fixed_address, null);
    await api('/users/me/provider', { token, method: 'PUT', body: {
      location_mode: 'mobile', fixed_latitude: 26.4, fixed_longitude: 44, fixed_address: 'عنوان يجب حذفه',
    } });
    assert.deepEqual(await savedProviderLocation(session.user.id), {
      location_mode: 'mobile', fixed_latitude: null, fixed_longitude: null, fixed_address: null,
    });
    // Older rows can contain work-location fields despite being mobile. An
    // unrelated save must also remove those stale values from the profile.
    await db.query('UPDATE provider_profiles SET fixed_latitude = ?, fixed_longitude = ?, fixed_address = ? WHERE user_id = ?',
      [26.4, 44, 'عنوان قديم للتنقل', session.user.id]);
    await api('/users/me/provider', { token, method: 'PUT', body: { bio: 'تحديث مقدم متنقل' } });
    assert.deepEqual(await savedProviderLocation(session.user.id), {
      location_mode: 'mobile', fixed_latitude: null, fixed_longitude: null, fixed_address: null,
    });
    const refreshed = await api('/auth/me', { token });
    assert.equal(Number(refreshed.user.latitude), 0);
    assert.equal(Number(refreshed.user.longitude), 0);
  });

  test('public provider profiles expose service mode and work address without private GPS or account details', async () => {
    const username = identity();
    const provider = await register({
      role: 'provider', username, email: `${username}@example.invalid`, phone: '0504444444',
      latitude: 26.35, longitude: 43.97, location_mode: 'both', fixed_address: 'عنوان عمل عام',
    });
    const client = await register({ role: 'client' });
    await api('/users/me/provider', { token: provider.token, method: 'PUT', body: { fixed_latitude: 26.2, fixed_longitude: 43.8 } });
    const owner = await api(`/users/${provider.user.id}`, { token: provider.token });
    assert.equal(Number(owner.user.latitude), 26.35);
    assert.equal(owner.user.email, `${username}@example.invalid`);
    assert.equal(Number(owner.provider.fixed_latitude), 26.2);
    for (const location_mode of ['both', 'fixed', 'mobile']) {
      await api('/users/me/provider', { token: provider.token, method: 'PUT', body: { location_mode } });
      for (const token of [undefined, client.token]) {
        const publicProfile = await api(`/users/${provider.user.id}`, { token });
        assert.equal(publicProfile.provider.location_mode, location_mode);
        assert.equal(publicProfile.provider.fixed_address, location_mode === 'mobile' ? null : 'عنوان عمل عام');
        for (const field of ['latitude', 'longitude', 'password_hash', 'email', 'phone', 'username', 'facebook_id', 'auth_version']) {
          assert.equal(Object.hasOwn(publicProfile.user, field), false, `Public user exposed ${field}`);
        }
        for (const field of ['fixed_latitude', 'fixed_longitude', 'email', 'phone']) {
          assert.equal(Object.hasOwn(publicProfile.provider, field), false, `Public provider exposed ${field}`);
        }
      }
    }
  });

  test('provider work location updates require the provider role and cannot target another provider', async () => {
    const own = await register({ role: 'provider', location_mode: 'both', fixed_address: 'عنوان مقدم أول' });
    const other = await register({ role: 'provider', location_mode: 'fixed', fixed_address: 'عنوان مقدم آخر' });
    const client = await register({ role: 'client' });
    const otherBefore = await savedProviderLocation(other.user.id);
    await api('/users/me/provider', { method: 'PUT', expected: 401, body: { location_mode: 'both' } });
    await api('/users/me/provider', { token: client.token, method: 'PUT', expected: 403, body: {
      user_id: other.user.id, location_mode: 'mobile',
    } });
    await api('/users/me/provider', { token: own.token, method: 'PUT', body: {
      user_id: other.user.id, location_mode: 'mobile',
    } });
    assert.equal((await savedProviderLocation(own.user.id)).location_mode, 'mobile');
    assert.deepEqual(await savedProviderLocation(other.user.id), otherBefore);
    assert.equal(await savedProviderLocation(client.user.id), null);
  });

  test('registration reports every conflicting field across roles without changing the existing account or password', async () => {
    const username = identity();
    const email = `${username}@example.invalid`;
    const phone = '0503333333';
    const original = await register({ username, email, phone, role: 'provider' });
    const before = await db.queryOne('SELECT * FROM users WHERE id = ?', [original.user.id]);
    const countBefore = Number((await db.queryOne('SELECT COUNT(*) AS total FROM users')).total);
    const replacementPassword = `RejectedReplacement-${crypto.randomBytes(8).toString('hex')}`;
    const duplicate = await registrationAttempt({
      username, email, phone, password: replacementPassword,
      full_name: 'اسم بديل لا ينبغي حفظه', role: 'client',
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.result.success, false);
    assert.deepEqual(duplicate.result.errors.map(error => error.field), ['email', 'phone', 'username']);
    assert.ok(duplicate.result.errors.every(error => typeof error.message === 'string' && error.message.length > 0));
    assert.equal(duplicate.result.message, duplicate.result.errors[0].message);
    assert.equal(duplicate.result.data, undefined);

    const phoneOnly = await registrationAttempt({ phone, role: 'client' });
    assert.equal(phoneOnly.status, 409);
    assert.deepEqual(phoneOnly.result.errors.map(error => error.field), ['phone']);
    const after = await db.queryOne('SELECT * FROM users WHERE id = ?', [original.user.id]);
    assert.ok(JSON.stringify(after) === JSON.stringify(before), 'Duplicate signup must leave every original account field unchanged');
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS total FROM users')).total), countBefore);
    assert.equal(await comparePassword(password, after.password_hash), true);
    assert.equal(await comparePassword(replacementPassword, after.password_hash), false);
    assert.equal((await api('/auth/me', { token: original.token })).user.role, 'provider');
  });

  // AYK-027: phone, password, optional name and an automatic location.
  const simpleArea = async () => {
    const districts = await db.query('SELECT id, city_id FROM districts WHERE city_id = 9 AND is_active = 1 ORDER BY id LIMIT 3');
    return { city_id: 9, district_id: Number(districts[0].id), districts: districts.map(row => Number(row.id)) };
  };
  const simpleRegister = async (body, expected = 201) => {
    const response = await fetch(`${base}/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onboarding_version: 2, password: '1234', phone: phoneIdentity(), latitude: 24.7136, longitude: 46.6753, ...body }),
    });
    const result = await response.json();
    assert.equal(response.status, expected, result.message);
    return result.data;
  };

  test('simple client signup needs only phone, password and location; name and address are filled in', async () => {
    const area = await simpleArea();
    const session = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    assert.match(session.user.full_name, /^عضو \d+$/); // AYK-461: «عضو» and the account number
    assert.equal(session.user.role, 'client');
    assert.ok(session.user.address && session.user.address.length >= 2);
    // Every account gets a permanent customer number, clients included.
    assert.match(session.referral_code, /^\d{2,6}$/, 'digits only (AYK-353)');
    assert.equal(session.user.referral_code, session.referral_code);
    const named = await simpleRegister({ role: 'client', full_name: 'سارة', city_id: area.city_id, district_id: area.district_id });
    assert.equal(named.user.full_name, 'سارة');
    // AYK-375: no point on the map is fine; the city and district are enough.
    await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id, latitude: undefined, longitude: undefined });
    await simpleRegister({ role: 'client', full_name: 'س', city_id: area.city_id, district_id: area.district_id }, 400);
    await simpleRegister({ role: 'both', city_id: area.city_id, district_id: area.district_id }, 400);
  });

  test('simple provider and "both" signups take services from several professions and one city districts, and return the coupon', async () => {
    const area = await simpleArea();
    const services = await db.query(`SELECT DISTINCT ON (s.category_id) s.id, s.category_id FROM services s JOIN categories c ON c.id = s.category_id
      WHERE s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL ORDER BY s.category_id, s.id LIMIT 2`);
    assert.equal(new Set(services.map(row => Number(row.category_id))).size, 2);
    const serviceIds = services.map(row => Number(row.id));
    const session = await simpleRegister({ role: 'both', city_id: area.city_id, district_id: area.district_id,
      service_ids: serviceIds, coverage_district_ids: area.districts.slice(0, 2), location_mode: 'mobile' });
    assert.equal(session.user.role, 'provider');
    assert.equal(Number(session.user.also_client), 1);
    assert.match(session.referral_code, /^\d{2,6}$/);
    const profile = await db.queryOne('SELECT category_id, service_ids, coverage_city_id FROM provider_profiles WHERE user_id = ?', [session.user.id]);
    assert.deepEqual(profile.service_ids, serviceIds);
    assert.equal(Number(profile.category_id), Number(services[0].category_id));
    assert.equal(Number(profile.coverage_city_id), 9);
    const covered = await db.query('SELECT district_id FROM provider_coverage_districts WHERE user_id = ? ORDER BY district_id', [session.user.id]);
    assert.deepEqual(covered.map(row => Number(row.district_id)), area.districts.slice(0, 2));
    const me = await api('/auth/me', { token: session.token });
    assert.equal(me.provider.coverage_districts.length, 2);

    // A "both" account requests other services; a provider-only account cannot.
    const request = await api('/requests', { method: 'POST', token: session.token, expected: 201, body: {
      title: 'أحتاج كهربائي', description: 'تمديد كهرباء في المطبخ', city_id: area.city_id, district_id: area.district_id,
      latitude: 24.7136, longitude: 46.6753 } });
    assert.ok(request.id || request.request?.id);
    // A "both" account never sees its own request as work for it (AYK-044).
    const ownBoard = await api('/requests/nearby?limit=50&matching=1', { token: session.token });
    assert.ok(!ownBoard.some(row => Number(row.id) === Number(request.id || request.request?.id)));
    const providerOnly = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: serviceIds.slice(0, 1), coverage_district_ids: area.districts.slice(0, 1),
      work_days: [0, 1, 2, 3, 4], work_from: '08:00', work_to: '17:00' });
    assert.equal(Number(providerOnly.user.also_client), 0);
    // AYK-040: working time chosen at sign-up, and the professions for the "My work" panel.
    const work = (await api('/auth/me', { token: providerOnly.token })).provider;
    assert.equal(work.work_days, '0,1,2,3,4');
    assert.equal(work.work_from, '08:00');
    assert.equal(work.work_to, '17:00');
    const [firstService] = await db.query('SELECT category_id FROM services WHERE id = ?', [serviceIds[0]]);
    assert.deepEqual(work.category_ids, [Number(firstService.category_id)]);
    await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: serviceIds.slice(0, 1), coverage_district_ids: area.districts.slice(0, 1), work_from: '25:00', work_to: '17:00' }, 400);
    await api('/requests', { method: 'POST', token: providerOnly.token, expected: 403, body: {
      title: 'طلب', description: 'وصف طلب تجريبي', city_id: area.city_id, district_id: area.district_id } });

    // "Did you find someone?": due an hour after posting, then daily; the requester can stop it.
    const requestId = Number(request.id || request.request?.id);
    const reminders = require('../services/requestReminderService');
    const [posted] = await db.query('SELECT remind_at FROM requests WHERE id = ?', [requestId]);
    // AYK-041: the requester is not reminded; providers contact them.
    assert.equal(posted.remind_at, null);
    assert.equal(await reminders.remindDue(new Date(Date.now() + 61 * 60 * 1000)), 0);
    await api(`/requests/${requestId}/reminders`, { method: 'PUT', token: providerOnly.token, expected: 404, body: { off: true } });
    await api(`/requests/${requestId}/reminders`, { method: 'PUT', token: session.token, body: { off: true } });
    assert.equal(Number((await api(`/requests/${requestId}`, { token: session.token })).reminders_off), 1);
    assert.equal(await reminders.remindDue(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)), 0);

    // Direct contact without a price, then "Agreed" assigns the request to that provider.
    const direct = await api('/requests', { method: 'POST', token: session.token, expected: 201, body: {
      description: 'تسريب في المطبخ', city_id: area.city_id, district_id: area.district_id } });
    const directId = Number(direct.id || direct.request?.id);
    const contacted = await api(`/requests/${directId}/contact`, { method: 'POST', token: providerOnly.token });
    assert.ok(contacted.conversation_id);
    assert.equal((await api(`/requests/${directId}/contact`, { method: 'POST', token: providerOnly.token })).conversation_id, contacted.conversation_id);
    await api(`/requests/${directId}/agree`, { method: 'POST', token: providerOnly.token, expected: 403, body: { provider_id: providerOnly.user.id } });
    await api(`/requests/${directId}/agree`, { method: 'POST', token: session.token, body: { provider_id: providerOnly.user.id } });
    const agreed = await api(`/requests/${directId}`, { token: session.token });
    assert.equal(agreed.status, 'assigned');
    assert.equal(Number(agreed.assigned_provider_id), Number(providerOnly.user.id));
    await api(`/requests/${directId}/contact`, { method: 'POST', token: providerOnly.token, expected: 409 });

    // "Matching me": a request outside the provider's professions is hidden; "All" still shows it.
    const all = await api('/requests/nearby?limit=50', { token: providerOnly.token });
    assert.ok(all.some(row => Number(row.id) === requestId));
    const matching = await api('/requests/nearby?limit=50&matching=1', { token: providerOnly.token });
    assert.ok(!matching.some(row => Number(row.id) === requestId));
    // AYK-391: the same profession, another of its services (e.g. «تسليك مجاري» for a plumber who
    // ticked «تمديدات سباكة»), in the provider's coverage: the provider sees it.
    const [sibling] = await db.query('SELECT id FROM services WHERE category_id = ? AND id <> ? AND is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1', [Number(firstService.category_id), serviceIds[0]]);
    if (sibling) {
      const other = await api('/requests', { method: 'POST', token: session.token, expected: 201, body: {
        title: 'خدمة أخرى من المهنة نفسها', description: 'طلب بخدمة أخرى من المهنة نفسها', service_id: Number(sibling.id),
        city_id: area.city_id, district_id: area.districts[0] } });
      const otherId = Number(other.id || other.request?.id);
      const board = await api('/requests/nearby?limit=50&matching=1', { token: providerOnly.token });
      assert.ok(board.some(row => Number(row.id) === otherId), 'a request in the provider\'s profession and coverage shows, whichever of its services');
    }
  });

  test('deleting one\'s own account (AYK-116): password required, identity erased, signing in no longer works', async () => {
    const area = await simpleArea();
    const phone = phoneIdentity();
    const doomed = await simpleRegister({ role: 'client', phone, city_id: area.city_id, district_id: area.district_id, full_name: 'سيُحذف' });
    await api('/users/me/delete', { method: 'POST', token: doomed.token, expected: 400, body: { password: 'wrong' } });
    await api('/users/me/delete', { method: 'POST', token: doomed.token, body: { password: '1234' } });
    const row = await db.queryOne('SELECT phone, email, is_active, deleted_at, full_name FROM users WHERE id = ?', [doomed.user.id]);
    assert.equal(row.phone, null);
    assert.equal(Number(row.is_active), 0);
    assert.ok(row.deleted_at);
    assert.notEqual(row.full_name, 'سيُحذف');
    await api('/auth/me', { token: doomed.token, expected: 401 });
    // The number can sign up again.
    await simpleRegister({ role: 'client', phone, city_id: area.city_id, district_id: area.district_id });
  });

  test('requester journey (AYK-041): phone sign-in, new requests announced, directory, direct contact and finished tasks leave the provider a day later', async () => {
    const area = await simpleArea();
    // A password is always required, and phone-code sign-in is unavailable without SMS.
    await simpleRegister({ role: 'client', password: '', city_id: area.city_id, district_id: area.district_id }, 422);
    await api('/auth/phone-code', { method: 'POST', expected: 503, body: { phone: '0551234567', purpose: 'login' } });

    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: [Number(service.id)], coverage_district_ids: [area.district_id], full_name: 'سباك الحي' });
    const other = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });

    // A new request is announced to providers of that profession in the district who work now.
    const posted = await api('/requests', { method: 'POST', token: client.token, expected: 201, body: {
      title: 'تسريب', description: 'تسريب في المطبخ', category_id: service.category_id } });
    const postedId = Number(posted.id);
    let notice = null;
    for (let i = 0; i < 150 && !notice; i += 1) { // AYK-456: a moment after saving
      notice = await db.queryOne("SELECT link FROM notifications WHERE user_id = ? AND type = 'request_new' ORDER BY id DESC LIMIT 1", [provider.user.id]);
      if (!notice) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(notice.link, `/requests/${postedId}`);
    // "Requests in your profession" lists it (AYK-079: the stored profession list is read correctly).
    const mine = await api('/requests/nearby?limit=50&matching=1', { token: provider.token });
    assert.ok(mine.some(item => Number(item.id) === postedId), 'a request in my profession and district is listed');

    // "My directory": add, list (with profession and district), ids.
    await api(`/users/me/directory/${provider.user.id}`, { method: 'POST', token: client.token });
    await api(`/users/me/directory/${provider.user.id}`, { method: 'POST', token: client.token });
    const directory = await api('/users/me/directory', { token: client.token });
    assert.equal(directory.length, 1);
    assert.equal(Number(directory[0].id), Number(provider.user.id));
    assert.ok(directory[0].district_name_ar);
    // Saved again under a chosen name (AYK-109); the list keeps it with the number.
    await api(`/users/me/directory/${provider.user.id}`, { method: 'POST', token: client.token, body: { nickname: 'سباك البيت' } });
    const named = (await api('/users/me/directory', { token: client.token }))[0];
    assert.equal(named.nickname, 'سباك البيت');
    assert.ok(named.referral_code);
    // A requester cannot be saved by someone who never chatted with them.
    await api(`/users/me/directory/${client.user.id}`, { method: 'POST', token: other.token, expected: 404 });
    assert.ok(directory[0].availability.state);
    assert.deepEqual(await api('/users/me/directory/ids', { token: client.token }), [Number(provider.user.id)]);
    await api(`/users/me/directory/${client.user.id}`, { method: 'POST', token: client.token, expected: 400 });

    // Direct contact: a request seen by that provider only, reopened rather than duplicated.
    const direct = await api('/requests/direct', { method: 'POST', token: client.token, body: { provider_id: provider.user.id } });
    assert.ok(direct.conversation_id);
    const again = await api('/requests/direct', { method: 'POST', token: client.token, body: { provider_id: provider.user.id } });
    assert.equal(again.request_id, direct.request_id);
    assert.equal(again.conversation_id, direct.conversation_id);
    const row = await db.queryOne('SELECT direct_provider_id, client_id FROM requests WHERE id = ?', [direct.request_id]);
    assert.equal(Number(row.direct_provider_id), Number(provider.user.id));
    // The provider it was sent to sees it among their requests; others do not (AYK-079).
    const mineDirect = await api('/requests/nearby?limit=50&matching=1', { token: provider.token });
    assert.ok(mineDirect.some(item => Number(item.id) === Number(direct.request_id)));
    const otherDirect = await api('/requests/nearby?limit=50&matching=1', { token: other.token });
    assert.ok(!otherDirect.some(item => Number(item.id) === Number(direct.request_id)));
    const board = await api('/requests/nearby?limit=50', { token: other.token });
    assert.ok(!board.some(item => Number(item.id) === Number(direct.request_id)));
    assert.ok(board.some(item => Number(item.id) === postedId));
    await api(`/requests/${direct.request_id}`, { token: other.token, expected: 404 });
    await api(`/requests/${direct.request_id}/contact`, { method: 'POST', token: other.token, expected: 403 });
    assert.equal(Number((await api(`/requests/${direct.request_id}`, { token: provider.token })).id), Number(direct.request_id));
    await api('/requests/direct', { method: 'POST', token: provider.token, expected: 403, body: { provider_id: other.user.id } });

    // "I found the provider": agreed and done; a day later it leaves the provider's lists, not the requester's archive.
    await api(`/requests/${direct.request_id}/agree`, { method: 'POST', token: client.token, body: { provider_id: provider.user.id } });
    // The assigned provider may withdraw (AYK-071): the request opens again and its owner is told;
    // the owner and outsiders cannot "withdraw".
    await api(`/requests/${direct.request_id}/status`, { method: 'PUT', token: client.token, expected: 403, body: { status: 'open' } });
    await api(`/requests/${direct.request_id}/status`, { method: 'PUT', token: other.token, expected: 403, body: { status: 'open' } });
    await api(`/requests/${direct.request_id}/status`, { method: 'PUT', token: provider.token, body: { status: 'open' } });
    const reopened = await db.queryOne('SELECT status, assigned_provider_id FROM requests WHERE id = ?', [direct.request_id]);
    assert.deepEqual([reopened.status, reopened.assigned_provider_id], ['open', null]);
    assert.ok(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_withdrawn'", [client.user.id]));
    // A provider whose offer was withdrawn can contact again instead of a 409 (AYK-080).
    await db.query("UPDATE offers SET status = 'withdrawn' WHERE request_id = ? AND provider_id = ?", [direct.request_id, provider.user.id]);
    assert.ok((await api(`/requests/${direct.request_id}/contact`, { method: 'POST', token: provider.token })).conversation_id);
    assert.equal((await db.queryOne('SELECT status FROM offers WHERE request_id = ? AND provider_id = ?', [direct.request_id, provider.user.id])).status, 'pending');
    await api(`/requests/${direct.request_id}/agree`, { method: 'POST', token: client.token, body: { provider_id: provider.user.id } });
    await api(`/requests/${direct.request_id}/status`, { method: 'PUT', token: client.token, body: { status: 'completed' } });
    const offersNow = await api('/offers/my?limit=50', { token: provider.token });
    assert.ok(offersNow.some(offer => Number(offer.request_id) === Number(direct.request_id)));
    // Review and warranty (AYK-081): one side proposes, the other accepts; the chat stays writable that long.
    await api(`/requests/${direct.request_id}/warranty`, { method: 'PUT', token: other.token, expected: 403, body: { days: 30 } });
    await api(`/requests/${direct.request_id}/warranty`, { method: 'PUT', token: provider.token, expected: 400, body: { days: 0 } });
    await api(`/requests/${direct.request_id}/warranty`, { method: 'PUT', token: provider.token, body: { days: 30 } });
    await api(`/requests/${direct.request_id}/warranty/accept`, { method: 'POST', token: provider.token, expected: 409 });
    await api(`/requests/${direct.request_id}/warranty/accept`, { method: 'POST', token: client.token });
    const warranted = await api(`/requests/${direct.request_id}`, { token: client.token });
    assert.deepEqual([Number(warranted.warranty_days), warranted.warranty_proposed_days, Number(warranted.contact_days)], [30, null, 30]);
    assert.ok(warranted.contact_until);
    const Conversation = require('../models/Conversation');
    await db.query("UPDATE requests SET completed_at = CURRENT_TIMESTAMP - INTERVAL '20 days' WHERE id = ?", [direct.request_id]);
    assert.equal(await Conversation.canSend(direct.conversation_id, provider.user.id), true, 'inside the agreed warranty');
    await db.query("UPDATE requests SET warranty_days = NULL WHERE id = ?", [direct.request_id]);
    assert.equal(await Conversation.canSend(direct.conversation_id, provider.user.id), false, 'past the market days without a warranty');
    await db.query("UPDATE requests SET completed_at = CURRENT_TIMESTAMP - INTERVAL '2 days', updated_at = CURRENT_TIMESTAMP - INTERVAL '2 days' WHERE id = ?", [direct.request_id]);
    assert.equal(await Conversation.canSend(direct.conversation_id, provider.user.id), true, 'within the market days');
    // AYK-423: the chat list shows conversations with messages; a word in this one keeps the check's intent.
    await db.query('INSERT INTO messages (conversation_id, sender_id, content) VALUES (?, ?, ?)', [direct.conversation_id, client.user.id, 'مرحبا']);
    const providerChatsSoon = await api('/chat/conversations', { token: provider.token });
    assert.ok(providerChatsSoon.some(chat => Number(chat.id) === Number(direct.conversation_id)), 'still in the provider chats');
    // Blocking (AYK-084): refused within the warranty days; otherwise it stops new contact until undone.
    await api(`/users/me/blocks/${provider.user.id}`, { method: 'POST', token: client.token, expected: 409 });
    await api(`/users/me/blocks/${client.user.id}`, { method: 'POST', token: client.token, expected: 400 });
    await api(`/users/me/blocks/${other.user.id}`, { method: 'POST', token: client.token });
    await api(`/requests/${postedId}/contact`, { method: 'POST', token: other.token, expected: 403 });
    // The one who blocked is told so, and how to undo it (AYK-107).
    await api('/requests/direct', { method: 'POST', token: client.token, expected: 403, body: { provider_id: other.user.id } });
    await api(`/users/me/blocks/${other.user.id}`, { method: 'DELETE', token: client.token });
    assert.ok((await api(`/requests/${postedId}/contact`, { method: 'POST', token: other.token })).conversation_id);
    await db.query("UPDATE requests SET completed_at = CURRENT_TIMESTAMP - INTERVAL '8 days', updated_at = CURRENT_TIMESTAMP - INTERVAL '8 days' WHERE id = ?", [direct.request_id]);
    const offersLater = await api('/offers/my?limit=50', { token: provider.token });
    assert.ok(!offersLater.some(offer => Number(offer.request_id) === Number(direct.request_id)));
    // Its archive keeps it; the active list does not (AYK-075).
    const tasksArchive = await api('/offers/my?scope=archive&limit=50', { token: provider.token });
    assert.ok(tasksArchive.some(offer => Number(offer.request_id) === Number(direct.request_id)));
    const tasksActive = await api('/offers/my?scope=active&limit=50', { token: provider.token });
    assert.ok(!tasksActive.some(offer => Number(offer.request_id) === Number(direct.request_id)));
    await api('/offers/my?scope=bad', { token: provider.token, expected: 422 });
    const reqArchive = await api('/requests/my?scope=archive', { token: client.token });
    assert.ok(reqArchive.some(item => Number(item.id) === Number(direct.request_id)));
    const reqActive = await api('/requests/my?scope=active', { token: client.token });
    assert.ok(!reqActive.some(item => Number(item.id) === Number(direct.request_id)));
    const providerChats = await api('/chat/conversations', { token: provider.token });
    assert.ok(!providerChats.some(chat => Number(chat.id) === Number(direct.conversation_id)));
    const clientChats = await api('/chat/conversations', { token: client.token });
    assert.ok(clientChats.some(chat => Number(chat.id) === Number(direct.conversation_id)));
    // The finished request's chat carries its status, so it shows in the chat archive.
    assert.equal(clientChats.find(chat => Number(chat.id) === Number(direct.conversation_id)).request_status, 'completed');
    const archive = await api('/requests/my?status=completed', { token: client.token });
    assert.ok(archive.some(item => Number(item.id) === Number(direct.request_id) && item.assigned_provider_name === 'سباك الحي'));

    // AYK-260 (the owner's decision): whoever is in my directory can be written to, a provider or
    // not. The provider keeps this requester. The request finished 8 days ago (above), so their
    // request chat is closed: "message" opens a plain conversation instead of ending in "not found",
    // the same one each time, and both can write in it. While the request chat is open, it is used.
    await api(`/users/me/directory/${client.user.id}/chat`, { method: 'POST', token: provider.token, expected: 404 }); // not in my directory yet
    await api(`/users/me/directory/${client.user.id}`, { method: 'POST', token: provider.token, body: { nickname: 'عميل الحي' } });
    const keptClient = async () => (await api('/users/me/directory', { token: provider.token })).find(item => Number(item.id) === Number(client.user.id));
    let kept = await keptClient();
    assert.equal(kept.is_provider, false);
    assert.equal(kept.can_message, false);
    const plain = await api(`/users/me/directory/${client.user.id}/chat`, { method: 'POST', token: provider.token });
    assert.ok(plain.conversation_id && Number(plain.conversation_id) !== Number(direct.conversation_id));
    assert.equal((await api(`/users/me/directory/${client.user.id}/chat`, { method: 'POST', token: provider.token })).conversation_id, plain.conversation_id);
    await api(`/chat/conversations/${plain.conversation_id}/messages`, { method: 'POST', token: provider.token, body: { content: 'السلام عليكم، عندنا عرض جديد' }, expected: 201 });
    await api(`/chat/conversations/${plain.conversation_id}/messages`, { method: 'POST', token: client.token, body: { content: 'وعليكم السلام' }, expected: 201 });
    assert.equal((await keptClient()).can_message, true);
    assert.equal((await api('/users/me/directory', { token: client.token })).find(item => Number(item.id) === Number(provider.user.id)).can_message, true);
    // A stranger's directory chat with someone they never saved is refused; so is one across a block.
    await api(`/users/me/directory/${client.user.id}/chat`, { method: 'POST', token: other.token, expected: 404 });
    await api(`/users/me/blocks/${provider.user.id}`, { method: 'POST', token: client.token });
    await api(`/users/me/directory/${client.user.id}/chat`, { method: 'POST', token: provider.token, expected: 403 });
    await api(`/users/me/blocks/${provider.user.id}`, { method: 'DELETE', token: client.token });
    await api(`/users/me/directory/${client.user.id}`, { method: 'DELETE', token: provider.token });

    await api(`/users/me/directory/${provider.user.id}`, { method: 'DELETE', token: client.token });
    assert.deepEqual(await api('/users/me/directory/ids', { token: client.token }), []);

    // AYK-261: numbers the person types in themselves, with notes. Their own: nobody else reads,
    // changes or removes them; a bad number is refused; nothing ties them to an account.
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 400, body: { name: 'بلا رقم' } });
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 400, body: { name: 'رقم خاطئ', phone: 'javascript:alert(1)' } });
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 400, body: { name: 'واتساب خاطئ', phone: '0501234567', whatsapp: 'abc' } });
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 400, body: { name: 'ملاحظة طويلة', phone: '0501234567', notes: 'ا'.repeat(1001) } });
    const typed = await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 201,
      body: { name: '  كهربائي الحارة ', phone: '+966 50 123-4567', notes: 'يأتي بعد العصر، سعره مناسب' } });
    assert.equal(typed.name, 'كهربائي الحارة');
    assert.equal(typed.phone, '+966501234567');
    assert.equal(typed.whatsapp, null);
    assert.deepEqual((await api('/users/me/directory/contacts', { token: client.token })).map(row => [row.id, row.notes]), [[typed.id, 'يأتي بعد العصر، سعره مناسب']]);
    assert.deepEqual(await api('/users/me/directory/contacts', { token: provider.token }), []);
    await api(`/users/me/directory/contacts/${typed.id}`, { method: 'PUT', token: provider.token, expected: 404, body: { name: 'دخيل', phone: '0500000000' } });
    await api(`/users/me/directory/contacts/${typed.id}`, { method: 'DELETE', token: provider.token });
    const edited = await api(`/users/me/directory/contacts/${typed.id}`, { method: 'PUT', token: client.token, body: { name: 'كهربائي الحارة', phone: '0501234567', whatsapp: '٠٥٥٥٥٥٥٥٥٥', notes: '' } });
    assert.deepEqual([edited.phone, edited.whatsapp, edited.notes], ['0501234567', '0555555555', null]);
    assert.equal((await api('/users/me/directory/contacts', { token: client.token })).length, 1);
    await api(`/users/me/directory/contacts/${typed.id}`, { method: 'DELETE', token: client.token });
    assert.deepEqual(await api('/users/me/directory/contacts', { token: client.token }), []);

    // AYK-314 (the owner's decision): a provider's numbers show to everyone only once the provider
    // turns them on, and a number is kept once in «دليلي».
    await db.query('UPDATE users SET phone = ? WHERE id = ?', ['0507654321', provider.user.id]);
    const publicPage = async () => (await api(`/users/${provider.user.id}`)).provider;
    let shownPage = await publicPage();
    assert.deepEqual([shownPage.public_phone, shownPage.public_whatsapp], [null, null], 'hidden until the provider turns them on');
    assert.equal(shownPage.whatsapp, undefined, 'the raw WhatsApp field is not public');
    await api('/users/me/provider', { method: 'PUT', token: provider.token, expected: 400, body: { whatsapp: 'not a number' } });
    await api('/users/me/provider', { method: 'PUT', token: provider.token, expected: 400, body: { show_phone: 'yes' } });
    await api('/users/me/provider', { method: 'PUT', token: provider.token, body: { show_phone: 1, show_whatsapp: 1, whatsapp: '٠٥٥٤٤٤٤٤٤٤' } });
    shownPage = await publicPage();
    assert.deepEqual([shownPage.public_phone, shownPage.public_whatsapp], ['0507654321', '0554444444']);
    await api(`/users/me/directory/${provider.user.id}`, { method: 'POST', token: client.token });
    const keptProvider = (await api('/users/me/directory', { token: client.token })).find(item => Number(item.id) === Number(provider.user.id));
    assert.deepEqual([keptProvider.public_phone, keptProvider.public_whatsapp], ['0507654321', '0554444444']);
    // WhatsApp shown without its own number uses the mobile.
    await api('/users/me/provider', { method: 'PUT', token: provider.token, body: { show_phone: 0, whatsapp: '' } });
    shownPage = await publicPage();
    assert.deepEqual([shownPage.public_phone, shownPage.public_whatsapp], [null, '0507654321']);
    // The same number typed in again, written another way, is refused and says where it is.
    const first = await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 201, body: { name: 'سباك', phone: '0531112222' } });
    const repeated = await (await fetch(`${base}/users/me/directory/contacts`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` },
      body: JSON.stringify({ name: 'سباك ثاني', phone: '+966 53 111 2222' }) })).json();
    assert.match(repeated.message, /سباك/);
    assert.equal(repeated.localized, true);
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 409, body: { name: 'نفس الواتساب', phone: '0539990000', whatsapp: '00966531112222' } });
    // A number a kept provider already shows is refused too; editing a contact keeps its own number.
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 409, body: { name: 'مكرر', phone: '0507654321' } });
    await api(`/users/me/directory/contacts/${first.id}`, { method: 'PUT', token: client.token, body: { name: 'سباك الحي', phone: '0531112222' } });
    // Turned off: hidden again, and the number may be typed in.
    await api('/users/me/provider', { method: 'PUT', token: provider.token, body: { show_whatsapp: 0 } });
    shownPage = await publicPage();
    assert.deepEqual([shownPage.public_phone, shownPage.public_whatsapp], [null, null]);
    await api('/users/me/directory/contacts', { method: 'POST', token: client.token, expected: 201, body: { name: 'جواله', phone: '0507654321' } });
    await db.query('DELETE FROM directory_contacts WHERE user_id = ?', [client.user.id]);
    await api(`/users/me/directory/${provider.user.id}`, { method: 'DELETE', token: client.token });
  });

  test('monthly subscriptions by area and profession (AYK-042): off by default, paid rules hide unsubscribed providers, free rules win', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 1');
    const categoryId = Number(service.category_id);
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', owner.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [owner.user.id]);
    const admin = require('../utils/jwt').sign({ id: owner.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });
    // AYK-456: the notices go out right after the request is translated, a moment after it is saved.
    const notified = async requestId => {
      const find = async () => Boolean(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new' AND link = ?", [provider.user.id, `/requests/${requestId}`]));
      for (let i = 0; i < 20; i += 1) { if (await find()) return true; await new Promise(resolve => setTimeout(resolve, 100)); }
      return find();
    };
    const post = async () => Number((await api('/requests', { method: 'POST', token: client.token, expected: 201, body: { category_id: categoryId } })).id);
    const listed = async () => (await api(`/providers/matching?category_id=${categoryId}`, { token: client.token })).providers.some(p => Number(p.id) === Number(provider.user.id));
    // The admin account may post a request (the owner tests the site with it).
    await api('/requests', { method: 'POST', token: admin, expected: 201, body: { category_id: categoryId } });
    try {
      // Off by default: nothing changes, nobody is asked to subscribe.
      assert.equal((await api('/admin/subscription-rules', { token: admin })).enabled, false);
      await api('/admin/subscription-rules', { token: client.token, expected: 403 });
      assert.ok(await notified(await post()));
      assert.ok(await listed());

      // On, with a paid rule for this profession in this city.
      await api('/admin/subscription-rules/enabled', { method: 'PUT', token: admin, body: { enabled: true } });
      const paid = await api('/admin/subscription-rules', { method: 'POST', token: admin, expected: 201, body: { city_id: area.city_id, category_id: categoryId } });
      await api('/admin/subscription-rules', { method: 'POST', token: admin, expected: 400, body: { city_id: 'x' } });
      const hidden = await post();
      assert.equal(await notified(hidden), false);
      assert.equal(await listed(), false);
      await api(`/requests/${hidden}/contact`, { method: 'POST', token: provider.token, expected: 402 });
      const status = await api('/subscriptions/requirement', { token: provider.token });
      assert.deepEqual(status, { enabled: true, required_category_ids: [categoryId], subscribed: false });
      // The requester is never stopped: contacting the provider still works.
      assert.ok((await api(`/requests/${hidden}/contact`, { method: 'POST', token: client.token, body: { provider_id: provider.user.id } })).conversation_id);

      // A paused rule no longer applies.
      await api(`/admin/subscription-rules/${paid.id}`, { method: 'PUT', token: admin, body: { is_active: false } });
      assert.ok(await listed());
      await api(`/admin/subscription-rules/${paid.id}`, { method: 'PUT', token: admin, body: { is_active: true } });
      assert.equal(await listed(), false);

      // A "free" rule for this rare profession wins over the paid one.
      await api('/admin/subscription-rules', { method: 'POST', token: admin, expected: 201, body: { category_id: categoryId, is_free: true } });
      assert.ok(await listed());
      assert.ok(await notified(await post()));
      assert.deepEqual((await api('/subscriptions/requirement', { token: provider.token })).required_category_ids, []);
    } finally {
      await db.query('DELETE FROM subscription_rules');
      await api('/admin/subscription-rules/enabled', { method: 'PUT', token: admin, body: { enabled: false } });
    }
    assert.equal((await api('/admin/subscription-rules', { token: admin })).rules.length, 0);
  });

  test('request voice description and photos reach contacted providers; the requester sends one message to all of them (AYK-043)', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const join = () => simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const [first, second, outsider] = [await join(), await join(), await join()];
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });

    // Only the profession is required; the problem is described by a voice note.
    const form = new FormData();
    form.append('category_id', String(service.category_id));
    form.append('files', new Blob([Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)])], { type: 'audio/mpeg' }), 'problem.mp3');
    const response = await fetch(`${base}/requests`, { method: 'POST', headers: { Authorization: `Bearer ${client.token}` }, body: form });
    const posted = (await response.json()).data;
    assert.equal(response.status, 201);
    assert.equal(posted.files.length, 1);
    assert.equal(posted.files[0].file_type, 'audio/mpeg');
    const media = (token, expected) => fetch(base.replace(/\/api$/, '') + posted.files[0].file_url, { headers: { Authorization: `Bearer ${token}` } })
      .then(res => assert.equal(res.status, expected));

    // A provider sees the voice note once in contact about the request, not before.
    await media(first.token, 404);
    assert.equal((await api(`/requests/${posted.id}`, { token: outsider.token })).files, undefined);
    const one = await api(`/requests/${posted.id}/contact`, { method: 'POST', token: first.token });
    const two = await api(`/requests/${posted.id}/contact`, { method: 'POST', token: second.token });
    assert.equal((await api(`/requests/${posted.id}`, { token: first.token })).files.length, 1);
    await media(first.token, 200);
    await media(outsider.token, 404);

    // "To everyone": one message from the requester lands in both chats.
    const everyone = await api(`/chat/conversations/${one.conversation_id}/messages`, { method: 'POST', token: client.token, expected: 201,
      body: { content: 'هل تستطيع الحضور اليوم؟', broadcast: '1' } });
    assert.equal(everyone.broadcast_count, 2);
    // Messages are translated for the reader automatically; only participants may ask.
    const translated = await api(`/chat/conversations/${two.conversation_id}/messages/${(await api(`/chat/conversations/${two.conversation_id}/messages`, { token: second.token })).at(-1).id}/translation?lang=ar`, { token: second.token });
    assert.equal(typeof translated.text, "string");
    await api(`/chat/conversations/${two.conversation_id}/messages/${everyone.id}/translation?lang=en`, { token: outsider.token, expected: 403 });
    // A page error reported by the browser is kept in the activity log.
    const reported = await fetch(`${base}/client-errors`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "TEST01", message: "boom", path: "/requests/1", version: "v" }) });
    assert.equal(reported.status, 204);
    assert.ok(await db.queryOne("SELECT id FROM activity_logs WHERE action = 'client.error' AND description LIKE 'TEST01%'"));
    // A device reports its system and capabilities (AYK-062): one row per user and device, updated.
    const device = body => fetch(`${base}/client-devices`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: JSON.stringify(body) });
    const caps = { device_key: 'test-device-1', os: 'ios', os_version: '17.4', browser: 'safari', standalone: true, push_permission: 'default', push_subscribed: false, webrtc: true, app_version: 'v1' };
    assert.equal((await device(caps)).status, 204);
    assert.equal((await device({ ...caps, push_permission: 'granted', push_subscribed: true, push_host: 'web.push.apple.com' })).status, 204);
    assert.equal((await fetch(`${base}/client-devices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(caps) })).status, 401);
    const rows = await db.query("SELECT * FROM device_reports WHERE device_key = 'test-device-1'");
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].os, rows[0].standalone, rows[0].push_subscribed, rows[0].push_host], ['ios', 1, 1, 'web.push.apple.com']);
    // The "Chats" badge counts unread chat messages, not notifications.
    assert.ok((await api('/chat/unread', { token: second.token })).count >= 1);
    assert.equal((await api('/chat/unread', { token: client.token })).count, 0);
    const inSecond = await api(`/chat/conversations/${two.conversation_id}/messages`, { token: second.token });
    assert.ok(inSecond.some(message => message.content === 'هل تستطيع الحضور اليوم؟'));
    // "Forward" after sending: one voice note to one chosen provider, then to everyone.
    const voice = new FormData();
    voice.append("message_type", "voice");
    voice.append("files", new Blob([Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64, 2)])], { type: "audio/mpeg" }), "note.mp3");
    const sentVoice = (await (await fetch(`${base}/chat/conversations/${one.conversation_id}/messages`, { method: "POST", headers: { Authorization: `Bearer ${client.token}` }, body: voice })).json()).data;
    const forward = (body, token = client.token, expected = 200) => api(`/chat/conversations/${one.conversation_id}/messages/${sentVoice.id}/forward`, { method: "POST", token, expected, body });
    assert.equal((await forward({ conversation_id: two.conversation_id })).count, 1);
    assert.equal((await forward({})).count, 1);
    await forward({ conversation_id: one.conversation_id }, client.token, 403);
    await forward({}, first.token, 404);
    const voices = (await api(`/chat/conversations/${two.conversation_id}/messages`, { token: second.token })).filter(message => message.message_type === "voice");
    assert.equal(voices.length, 2);
    const heard = await fetch(base.replace(/\/api$/, "") + voices[0].files[0].file_url, { headers: { Authorization: `Bearer ${second.token}` } });
    assert.equal(heard.status, 200);
    assert.equal((await api("/chat/conversations", { token: client.token })).find(c => Number(c.id) === Number(two.conversation_id)).other_user.referral_code, second.user.referral_code);
    // "Private", and a provider's broadcast request, stay in one chat.
    assert.equal((await api(`/chat/conversations/${one.conversation_id}/messages`, { method: 'POST', token: client.token, expected: 201, body: { content: 'خاص' } })).broadcast_count, 1);
    assert.equal((await api(`/chat/conversations/${two.conversation_id}/messages`, { method: 'POST', token: second.token, expected: 201, body: { content: 'رد', broadcast: '1' } })).broadcast_count, 1);
    assert.ok(!(await api(`/chat/conversations/${two.conversation_id}/messages`, { token: second.token })).some(message => message.content === 'خاص'));
    // "🔔 Remind" (AYK-052): alerts the other side again, once a minute; outsiders cannot.
    const alerts = async () => Number((await db.queryOne("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'new_message'", [first.user.id])).n);
    const before = await alerts();
    assert.equal((await api(`/chat/conversations/${one.conversation_id}/nudge`, { method: 'POST', token: client.token })).nudged, true);
    assert.equal(await alerts(), before + 1);
    await api(`/chat/conversations/${one.conversation_id}/nudge`, { method: 'POST', token: client.token, expected: 429 });
    await api(`/chat/conversations/${one.conversation_id}/nudge`, { method: 'POST', token: outsider.token, expected: 403 });
  });

  test('a requester signs up without a location and their first request keeps its place on the account (AYK-044)', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    // No location at all, and a city without its district: both sign up.
    const bare = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
    await simpleRegister({ role: 'client', city_id: area.city_id });
    // A provider still needs an area.
    await simpleRegister({ role: 'provider', latitude: undefined, longitude: undefined, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] }, 400);
    const before = await db.queryOne('SELECT city_id FROM users WHERE id = ?', [bare.user.id]);
    assert.equal(before.city_id, null);
    // Posting with the device location saves it, with the area names as the address.
    await api('/requests', { method: 'POST', token: bare.token, expected: 201, body: {
      category_id: service.category_id, city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } });
    const after = await db.queryOne('SELECT u.city_id, u.district_id, p.address FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ?', [bare.user.id]);
    assert.equal(Number(after.city_id), area.city_id);
    assert.equal(Number(after.district_id), area.district_id);
    assert.ok(after.address);
    // The next request needs nothing but the profession.
    const next = await api('/requests', { method: 'POST', token: bare.token, expected: 201, body: { category_id: service.category_id } });
    assert.equal(Number(next.district_id), area.district_id);
  });

  test('a first request sent from the page without a map keeps its city and district on the account, and says so (AYK-573)', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const bare = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
    // The request page sends the area only (no point, no address).
    const first = await api('/requests', { method: 'POST', token: bare.token, expected: 201, body: {
      category_id: service.category_id, city_id: area.city_id, district_id: area.district_id } });
    assert.equal(first.account_location_saved, true);
    const after = await db.queryOne('SELECT city_id, district_id FROM users WHERE id = ?', [bare.user.id]);
    assert.equal(Number(after.city_id), area.city_id);
    assert.equal(Number(after.district_id), area.district_id);
    // What the account page reads back is the same place.
    const me = await api('/auth/me', { token: bare.token });
    assert.equal(Number((me.user || me).city_id), area.city_id);
    // A second request in the same place changes nothing on the account, and does not claim it did.
    const second = await api('/requests', { method: 'POST', token: bare.token, expected: 201, body: { category_id: service.category_id } });
    assert.equal(second.account_location_saved, false);
  });

  test('a request moved to another city drops the old map point and address (AYK-573)', async () => {
    const area = await simpleArea();
    const other = await db.queryOne('SELECT id FROM cities WHERE id <> ? ORDER BY id LIMIT 1', [area.city_id]);
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const made = await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      category_id: service.category_id, city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753, address: 'شارع التجربة 12' } });
    await api(`/requests/${made.id}`, { method: 'PUT', token: owner.token, body: { city_id: other.id } });
    const row = await db.queryOne('SELECT city_id, district_id, latitude, longitude, address FROM requests WHERE id = ?', [made.id]);
    assert.equal(Number(row.city_id), Number(other.id));
    assert.equal(row.latitude, null);
    assert.equal(row.address, null);
  });

  test('messages to the administration with reply reminders, and the admin manages a city districts (AYK-045, AYK-046)', async () => {
    const area = await simpleArea();
    const writer = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const other = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', owner.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [owner.user.id]);
    const admin = require('../utils/jwt').sign({ id: owner.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });

    // A suggestion reaches the admin inbox as unread, and the admins are told.
    await api('/support', { method: 'POST', token: writer.token, expected: 400, body: { topic: 'suggestion', body: '  ' } });
    const ticket = await api('/support', { method: 'POST', token: writer.token, expected: 201, body: { topic: 'suggestion', body: 'أقترح إضافة مهنة' } });
    assert.equal(ticket.topic, 'suggestion');
    assert.ok((await api('/admin/support/unread', { token: admin })).count >= 1);
    assert.ok(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'support_new'", [owner.user.id]));
    await api('/admin/support', { token: writer.token, expected: 403 });
    await api(`/support/${ticket.id}`, { token: other.token, expected: 404 });

    // The admin reads and replies: the writer gets a notification and an unread count.
    const opened = await api(`/admin/support/${ticket.id}`, { token: admin });
    assert.equal(opened.messages.length, 1);
    await api(`/admin/support/${ticket.id}/messages`, { method: 'POST', token: admin, expected: 201, body: { body: 'شكرًا، سنضيفها' } });
    assert.equal((await api('/support/unread', { token: writer.token })).count, 1);
    assert.ok(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'support_reply'", [writer.user.id]));
    const read = await api(`/support/${ticket.id}`, { token: writer.token });
    assert.equal(read.messages.length, 2);
    assert.equal(read.status, 'answered');
    assert.equal((await api('/support/unread', { token: writer.token })).count, 0);
    await api(`/support/${ticket.id}/messages`, { method: 'POST', token: writer.token, expected: 201, body: { body: 'متى؟' } });
    await api(`/admin/support/${ticket.id}/status`, { method: 'PUT', token: admin, body: { status: 'closed' } });
    assert.equal((await api('/support', { token: writer.token })).find(row => row.id === ticket.id).status, 'closed');

    // The admin adds, renames and switches off a district of a city.
    const made = await api('/districts', { method: 'POST', token: admin, expected: 201, body: { city_id: area.city_id, name_ar: 'حي التجربة' } });
    await api(`/districts/${made.id}`, { method: 'PUT', token: admin, body: { name_ar: 'حي التجربة الجديد', is_active: 0 } });
    const all = await api(`/districts?city_id=${area.city_id}&all=true`, { token: admin });
    assert.ok(all.some(row => row.id === made.id && row.name_ar === 'حي التجربة الجديد' && Number(row.is_active) === 0));
    const visible = await api(`/districts?city_id=${area.city_id}`);
    assert.ok(!visible.some(row => row.id === made.id));
    await api('/districts', { method: 'POST', token: writer.token, expected: 403, body: { city_id: area.city_id, name_ar: 'حي' } });
  });

  test('an account changes its type: client to "both" with work details, back to client, and provider again reusing the kept profile', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const session = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const change = (body, expected = 200) => api('/users/me/role', { method: 'PUT', token: session.token, body, expected });

    await change({ role: 'admin' }, 400);
    await change({ role: 'both' }, 400); // no profession yet
    await change({ role: 'both', service_ids: [Number(service.id)] }, 400); // no coverage
    await change({ role: 'both', service_ids: [Number(service.id)], coverage_district_ids: area.districts.slice(0, 1), location_mode: 'fixed' }, 400); // no venue point
    const both = await change({ role: 'both', service_ids: [Number(service.id)], coverage_district_ids: area.districts.slice(0, 1), location_mode: 'mobile' });
    assert.equal(both.role, 'provider');
    assert.equal(Number(both.also_client), 1);
    assert.deepEqual((await db.queryOne('SELECT service_ids FROM provider_profiles WHERE user_id = ?', [session.user.id])).service_ids, [Number(service.id)]);

    // An open request as a client blocks "provider only", but not staying "both".
    const request = await api('/requests', { method: 'POST', token: session.token, expected: 201, body: {
      title: 'أحتاج سباك', description: 'تسريب في الحمام', city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } });
    await change({ role: 'provider' }, 409);
    await db.query(`UPDATE requests SET status = 'cancelled' WHERE id = ?`, [Number(request.id || request.request?.id)]);

    // An assigned job blocks leaving the provider side.
    const job = await db.queryOne(`INSERT INTO requests (client_id, title, description, status, assigned_provider_id, city_id)
      VALUES (?, 'عمل جارٍ', 'عمل مسند لمقدم الخدمة', 'assigned', ?, ?) RETURNING id`, [session.user.id, session.user.id, area.city_id]);
    await change({ role: 'client' }, 409);
    await db.query('DELETE FROM requests WHERE id = ?', [job.id]);

    const client = await change({ role: 'client' });
    assert.equal(client.role, 'client');
    // The kept provider profile means no work details are needed to return.
    const provider = await change({ role: 'provider' });
    assert.equal(provider.role, 'provider');
    assert.equal(Number(provider.also_client), 0);
  });

  test('AYK-411: right after sign-up a requester becomes a provider with a profession only, or with one written in', async () => {
    const service = await db.queryOne('SELECT id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    // A new account with no area at all, as the simple sign-up makes it.
    const first = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
    const change = (token, body, expected = 200) => api('/users/me/role', { method: 'PUT', token, body, expected });
    await change(first.token, { role: 'provider', quick: true }, 400); // nothing chosen, nothing written
    await change(first.token, { role: 'provider', quick: true, suggested_profession: 'x' }, 400); // too short
    await change(first.token, { role: 'provider', service_ids: [Number(service.id)] }, 400); // the full change still needs the area
    const picked = await change(first.token, { role: 'provider', quick: true, service_ids: [Number(service.id)] });
    assert.equal(picked.role, 'provider');
    assert.deepEqual((await db.queryOne('SELECT service_ids FROM provider_profiles WHERE user_id = ?', [first.user.id])).service_ids, [Number(service.id)]);

    const second = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
    const wrote = await change(second.token, { role: 'provider', quick: true, service_ids: [], suggested_profession: 'مصلح ساعات' });
    assert.equal(wrote.role, 'provider');
    assert.deepEqual((await db.queryOne('SELECT service_ids FROM provider_profiles WHERE user_id = ?', [second.user.id])).service_ids, []);

    // AYK-412: signed up without an invitation link, the invitation number typed after the professions links the account.
    const code = first.referral_code || (await db.queryOne('SELECT referral_code FROM users WHERE id = ?', [first.user.id])).referral_code;
    const third = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
    await api('/wallet/coupon', { method: 'POST', token: third.token, body: { code: 'ZZZZ9999' }, expected: 404 });
    await api('/wallet/coupon', { method: 'POST', token: third.token, body: { code } });
    await change(third.token, { role: 'provider', quick: true, service_ids: [Number(service.id)] });
    assert.equal(Number((await db.queryOne('SELECT referred_by FROM users WHERE id = ?', [third.user.id])).referred_by), Number(first.user.id));
  });

  test('AYK-413: a visitor sees open requests without the owner photo and every provider; chatting needs an account', async () => {
    const area = await simpleArea();
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query("UPDATE users SET avatar = '/uploads/avatars/test.webp' WHERE id = ?", [owner.user.id]);
    const made = await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'أحتاج كهربائي للمجلس', description: 'تركيب إنارة في المجلس', city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } });
    const id = Number(made.id || made.request?.id);
    const guestList = await fetch(`${base}/requests/nearby?limit=50`).then(r => r.json());
    const seen = guestList.data.find(row => Number(row.id) === id);
    assert.ok(seen, 'the visitor sees the open request');
    assert.equal(seen.client_avatar, null);
    for (const key of ['client_name', 'client_phone', 'latitude', 'longitude', 'address']) assert.ok(!seen[key], `no ${key} for a visitor`);
    const guestOne = await fetch(`${base}/requests/${id}`).then(r => r.json());
    assert.equal(guestOne.data.client_avatar, null);
    assert.ok(!guestOne.data.client_name);
    const signedIn = (await api('/requests/nearby?limit=50', { token: owner.token })).find(row => Number(row.id) === id);
    assert.equal(signedIn.client_avatar, '/uploads/avatars/test.webp');
    const everyone = await fetch(`${base}/providers/matching?scope=all`).then(r => r.json());
    assert.equal(everyone.success, true);
    assert.ok(Array.isArray(everyone.data.providers));
    const chat = await fetch(`${base}/chat/conversations`).then(r => r.status);
    assert.equal(chat, 401);
    await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-418/438/439: a requester shows name/phone/WhatsApp to service providers only, after turning it on; sharing needs their permission', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id, s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const otherSvc = await db.queryOne('SELECT s.id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL AND s.category_id <> ? ORDER BY s.id LIMIT 1', [svc.category_id]);
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const made = await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'طلب للتواصل', description: 'تجربة إظهار الرقم', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } });
    const id = Number(made.id || made.request?.id);
    const makeProvider = async serviceId => {
      const session = await simpleRegister({ role: 'client', latitude: undefined, longitude: undefined });
      await api('/users/me/role', { method: 'PUT', token: session.token, body: { role: 'provider', quick: true, service_ids: [Number(serviceId)] } });
      await db.query('UPDATE users SET city_id = ?, district_id = ? WHERE id = ?', [area.city_id, area.district_id, session.user.id]); // inside the request's area
      return session;
    };
    const same = await makeProvider(svc.id);
    const other = await makeProvider(otherSvc.id);
    const seenBy = async token => {
      const one = token ? await api(`/requests/${id}`, { token }) : (await fetch(`${base}/requests/${id}`).then(r => r.json())).data;
      return { phone: one.client_contact_phone || null, whatsapp: one.client_contact_whatsapp || null, ...(one.client_contact_name ? { name: one.client_contact_name } : {}) };
    };
    assert.deepEqual(await seenBy(same.token), { phone: null, whatsapp: null }, 'off until the requester turns it on');
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_phone: 1, share_whatsapp: 1, marketing_opt_in: 1 } });
    const me = await api('/auth/me', { token: owner.token });
    const meUser = me.user || me;
    assert.equal(Number(meUser.share_phone), 1);
    assert.equal(Number(meUser.marketing_opt_in), 1);
    const shown = await seenBy(same.token);
    assert.equal(shown.phone, owner.user.phone);
    assert.equal(shown.whatsapp, owner.user.phone, 'WhatsApp defaults to the phone');
    const listed = (await api('/requests/nearby?limit=100&scope=all', { token: same.token })).find(row => Number(row.id) === id);
    if (listed) assert.equal(listed.client_contact_phone, owner.user.phone);
    // AYK-493 (reverses AYK-438): only a provider of the request's profession (inside his coverage) gets them.
    assert.equal((await seenBy(other.token)).phone, null, 'a provider of another profession only reads the request');
    assert.deepEqual(await seenBy(null), { phone: null, whatsapp: null }, 'level 1: a visitor sees nothing');
    const requester = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    assert.deepEqual(await seenBy(requester.token), { phone: null, whatsapp: null }, 'level 1: another requester sees nothing');
    // AYK-439: only service providers, never visitors or other requesters; no «everyone» level.
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_name: 1 } });
    assert.ok((await seenBy(same.token)).name, 'the name reaches providers who may contact');
    assert.deepEqual(await seenBy(null), { phone: null, whatsapp: null }, 'never a visitor');
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_phone: 2 }, expected: 400 });
    const flag = async token => Number((token ? await api(`/requests/${id}`, { token }) : (await fetch(`${base}/requests/${id}`).then(r => r.json())).data).client_allow_share);
    assert.equal(await flag(same.token), 0, 'sharing off until the requester allows it');
    await api('/users/me', { method: 'PUT', token: owner.token, body: { allow_request_share: 1 } });
    assert.equal(await flag(same.token), 1);
    assert.equal(await flag(null), 1, 'the permission is visible to every viewer');
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_name: 0, allow_request_share: 0 } });
    await api('/users/me', { method: 'PUT', token: owner.token, body: { whatsapp_number: '0555000111' } });
    assert.equal((await seenBy(same.token)).whatsapp.replace(/\D/g, '').slice(-9), '555000111');
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_phone: 'yes' }, expected: 400 });
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_phone: 0, share_whatsapp: 0 } });
    assert.deepEqual(await seenBy(same.token), { phone: null, whatsapp: null }, 'turned off again');
    await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-420: published requests teach the site dialect words; the administration approves or blocks them', async () => {
    const area = await simpleArea();
    const cats = await db.query('SELECT id FROM categories WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 2');
    const [first, second] = cats.map(row => Number(row.id));
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', owner.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [owner.user.id]);
    const admin = require('../utils/jwt').sign({ id: owner.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });
    const learned = async () => (await fetch(`${base}/requests/learned-terms`).then(r => r.json())).data;
    const made = [];
    const post = async (title, categoryId) => {
      const res = await api('/requests', { method: 'POST', token: client.token, expected: 201, body: {
        title, description: title, category_id: categoryId, city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } });
      made.push(Number(res.id || res.request?.id));
      await new Promise(r => setTimeout(r, 150)); // learning runs right after the reply
    };
    await post('الزرنيخ خربان عندي', first);
    await post('أبي أحد يصلح الزرنيخ', first);
    require('../services/dialectLearning').forget();
    assert.ok(!(await learned()).some(row => row.term === 'زرنيخ'), 'two requests are not enough');
    await post('الزرنيخ يطلع صوت', first);
    require('../services/dialectLearning').forget();
    const word = (await learned()).find(row => row.term === 'زرنيخ');
    assert.ok(word, 'three requests for one profession teach the word');
    assert.equal(Number(word.category_id), first);
    assert.ok(!(await learned()).some(row => ['ابي', 'عندي', 'احد'].includes(row.term)), 'request words are never learned');
    const noRaw = await db.queryOne("SELECT COUNT(*) AS n FROM dialect_terms WHERE term LIKE '%عندي%' OR term ~ '[0-9]'");
    assert.equal(Number(noRaw.n), 0);

    const list = await api('/admin/dialect-terms', { token: admin });
    assert.equal(list.terms.find(row => row.term === 'زرنيخ').status, 'learned');
    await api(`/admin/dialect-terms/${encodeURIComponent('الزرنيخ')}`, { method: 'PUT', token: admin, body: { status: 'blocked' } });
    assert.ok(!(await learned()).some(row => row.term === 'زرنيخ'), 'blocked: not used');
    await api(`/admin/dialect-terms/${encodeURIComponent('زرنيخ')}`, { method: 'PUT', token: admin, body: { status: 'approved', category_id: second } });
    assert.equal(Number((await learned()).find(row => row.term === 'زرنيخ').category_id), second, 'approved for another profession');
    await api(`/admin/dialect-terms/${encodeURIComponent('زرنيخ')}`, { method: 'PUT', token: admin, body: { status: 'nonsense' }, expected: 400 });
    await api(`/admin/dialect-terms/${encodeURIComponent('زرنيخ')}`, { method: 'PUT', token: client.token, body: { status: 'blocked' }, expected: 403 });
    await api(`/admin/dialect-terms/${encodeURIComponent('زرنيخ')}`, { method: 'PUT', token: admin, body: { status: 'clear' } });
    for (const id of made) await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-423: the chat list shows only conversations with messages; an empty one appears after the first message', async () => {
    const area = await simpleArea();
    const one = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const two = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    // AYK-580: a chat with no request is opened with a service provider (not with any member by id).
    await api('/chat/conversations', { method: 'POST', token: one.token, expected: 403, body: { user_id: two.user.id } });
    await db.query("UPDATE users SET role = 'provider' WHERE id = ?", [two.user.id]);
    const opened = await api('/chat/conversations', { method: 'POST', token: one.token, expected: 201, body: { user_id: two.user.id } });
    const listed = async token => (await api('/chat/conversations', { token })).map(row => Number(row.id));
    assert.ok(!(await listed(one.token)).includes(Number(opened.id)), 'empty: not in the opener\'s list');
    assert.ok(!(await listed(two.token)).includes(Number(opened.id)), 'empty: not in the other\'s list');
    const conv = await api(`/chat/conversations/${opened.id}`, { token: one.token });
    assert.equal(Number(conv.id), Number(opened.id), 'it still opens by its link');
    await api(`/chat/conversations/${opened.id}/messages`, { method: 'POST', token: one.token, expected: 201, body: { content: 'مرحبا' } });
    assert.ok((await listed(one.token)).includes(Number(opened.id)), 'after the first message it is listed');
    assert.ok((await listed(two.token)).includes(Number(opened.id)));
  });

  test('AYK-437: support WhatsApp taps are kept (signed in or not) and support marks them reviewed', async () => {
    const area = await simpleArea();
    const member = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', owner.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [owner.user.id]);
    const admin = require('../utils/jwt').sign({ id: owner.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });
    await api('/support/whatsapp', { method: 'POST', expected: 201, body: { page: '/guide', message: 'زائر\u0007 يسأل', lang: 'ar' } });
    await api('/support/whatsapp', { method: 'POST', token: member.token, expected: 201, body: { page: 'https://evil.example/x', message: 'x'.repeat(2000) } });
    const list = await api('/admin/support/whatsapp?handled=0', { token: admin });
    const guest = list.items.find(row => row.page === '/guide' && !row.user_id);
    const mine = list.items.find(row => Number(row.user_id) === Number(member.user.id));
    assert.ok(guest && mine, 'both taps listed');
    assert.equal(guest.message, 'زائر يسأل', 'control characters removed');
    assert.equal(mine.page, null, 'only a path on the site is kept as the page');
    assert.equal(mine.message.length, 1000, 'the text is clipped');
    assert.ok(list.unhandled >= 2);
    const done = await api(`/admin/support/whatsapp/${mine.id}`, { method: 'PUT', token: admin, body: { handled: true } });
    assert.ok(done.handled_at);
    assert.ok(!(await api('/admin/support/whatsapp?handled=0', { token: admin })).items.some(row => row.id === mine.id));
    assert.ok((await api('/admin/support/whatsapp?handled=1', { token: admin })).items.some(row => row.id === mine.id && row.handled_by_name));
    await api(`/admin/support/whatsapp/${mine.id}`, { method: 'PUT', token: member.token, body: { handled: true }, expected: 403 });
    await api('/admin/support/whatsapp', { token: member.token, expected: 403 });
    await db.query('DELETE FROM support_whatsapp_contacts WHERE id IN (?, ?)', [guest.id, mine.id]);
  });

  test('AYK-440: the board shows every open request ranked by profession and area; filters and the admin switch narrow it', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id, s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const other = await db.queryOne('SELECT c.id FROM categories c WHERE c.is_active = 1 AND c.deleted_at IS NULL AND c.id <> ? ORDER BY c.id LIMIT 1', [svc.category_id]);
    const farCity = await db.queryOne('SELECT d.id AS district_id, d.city_id FROM districts d WHERE d.city_id <> ? AND d.is_active = 1 ORDER BY d.id LIMIT 1', [area.city_id]);
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const far = await simpleRegister({ role: 'client', city_id: farCity.city_id, district_id: farCity.district_id });
    const post = async (session, categoryId, city, district) => Number((await api('/requests', { method: 'POST', token: session.token, expected: 201, body: {
      title: 'طلب للوحة', description: 'تجربة اللوحة', category_id: Number(categoryId), city_id: city, district_id: district, latitude: 24.7136, longitude: 46.6753 } })).id);
    const both = await post(owner, svc.category_id, area.city_id, area.district_id);
    const areaOnly = await post(owner, other.id, area.city_id, area.district_id);
    const profOnly = await post(far, svc.category_id, farCity.city_id, farCity.district_id);
    const neither = await post(far, other.id, farCity.city_id, farCity.district_id);
    const provider = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await api('/users/me/role', { method: 'PUT', token: provider.token, body: { role: 'provider', quick: true, service_ids: [Number(svc.id)] } });
    const ours = [both, areaOnly, profOnly, neither];
    const board = async (q = '') => (await api(`/requests/nearby?board=1&limit=100${q}`, { token: provider.token })).map(row => Number(row.id)).filter(id => ours.includes(id));
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    assert.deepEqual(await board(), [both, areaOnly, profOnly, neither], 'everything, ranked: both, area, profession, the rest');
    assert.deepEqual(await board('&f_prof=1'), [both, profOnly], 'my profession only');
    assert.deepEqual(await board('&f_area=1'), [both, areaOnly], 'my area only');
    assert.deepEqual(await board('&f_prof=1&f_area=1'), [both], 'both filters');
    await db.query("UPDATE settings SET setting_value = 'true' WHERE setting_key = 'marketplace_restrict_views'");
    assert.deepEqual(await board(), [both], 'restricted by the administration: profession in the area only');
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    // A requester sees others' requests ranked by their own area and what they asked for.
    const viewer = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await post(viewer, svc.category_id, area.city_id, area.district_id);
    const seen = (await api('/requests/nearby?board=1&limit=100&as=requester', { token: viewer.token })).map(row => Number(row.id)).filter(id => ours.includes(id));
    assert.deepEqual(seen, [both, areaOnly, profOnly, neither]);
    assert.ok(!(await api('/requests/nearby?board=1&limit=100&as=requester', { token: viewer.token })).some(row => row.client_contact_phone), 'no requester details to a requester');
    // AYK-446: «مشابه لطلبي» (one request) / «مشابه لطلباتي» (more): the board says how many.
    const metaOf = async () => (await (await fetch(`${base}/requests/nearby?board=1&limit=1&as=requester`, { headers: { Authorization: `Bearer ${viewer.token}` } })).json()).meta.board.my_requests;
    assert.equal(await metaOf(), 1);
    await post(viewer, svc.category_id, area.city_id, area.district_id);
    assert.equal(await metaOf(), 2);
    for (const id of ours) await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-441: the board is never blank: nothing for a filter shows the rest, and recent work shows', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id, s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const helper = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const post = async () => Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'طلب نُفّذ', description: 'تجربة النشاط', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    const open = await post();
    const done = await post();
    await db.query("UPDATE requests SET status = 'completed', assigned_provider_id = ?, agreed_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP WHERE id = ?", [helper.user.id, done]);
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    const raw = async (q, token) => (await (await fetch(`${base}/requests/nearby?${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).json());
    // A requester who has asked for nothing: «حسب طلبي» matches nothing, so the rest comes, marked.
    const viewer = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const wide = await raw('board=1&as=requester&f_prof=1&limit=100', viewer.token);
    assert.equal(wide.meta.board.fallback, true);
    assert.ok(wide.data.some(row => Number(row.id) === open), 'the rest is shown');
    // The administration's restriction is kept: no fallback then.
    await db.query("UPDATE settings SET setting_value = 'true' WHERE setting_key = 'marketplace_restrict_views'");
    const strict = await raw('board=1&as=requester&limit=100', viewer.token);
    assert.equal(strict.meta.board.fallback, false);
    assert.equal(strict.data.length, 0);
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    // AYK-442: «تم مؤخرًا»: profession, city and the agreement's time only; by period, profession and area.
    const recent = async (q, token) => ((await (await fetch(`${base}/requests/recent?limit=50&${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).json()).data);
    const guestRows = await recent('days=30');
    const row = guestRows.find(item => Number(item.id) === done);
    assert.ok(row, 'a visitor sees the agreement');
    assert.equal(row.status, 'done');
    assert.ok(row.agreed_at && row.category_name && row.city_name, 'profession, city and when');
    for (const key of ['title', 'description', 'client_id', 'client_name', 'assigned_provider_id', 'assigned_provider_name']) assert.ok(!(key in row), `no ${key}`);
    assert.ok(!guestRows.some(item => Number(item.id) === open), 'open requests are not agreements');
    assert.ok(!(await recent('days=30', owner.token)).some(item => Number(item.id) === done), 'not shown to its own requester');
    await db.query("UPDATE requests SET agreed_at = CURRENT_TIMESTAMP - INTERVAL '10 days' WHERE id = ?", [done]);
    assert.ok(!(await recent('days=7')).some(item => Number(item.id) === done), 'older than the period chosen');
    assert.ok((await recent('days=30')).some(item => Number(item.id) === done), 'within the period chosen');
    // A provider in that profession and area keeps it with both filters; a requester who asked nothing loses it with «حسب طلبي».
    const pro = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await api('/users/me/role', { method: 'PUT', token: pro.token, body: { role: 'provider', quick: true, service_ids: [Number(svc.id)] } });
    assert.ok((await recent('days=30&f_prof=1&f_area=1', pro.token)).some(item => Number(item.id) === done), 'my profession in my area');
    assert.ok((await recent('days=30&as=requester&f_area=1', viewer.token)).some(item => Number(item.id) === done), 'my area');
    assert.ok(!(await recent('days=30&as=requester&f_prof=1', viewer.token)).some(item => Number(item.id) === done), 'nothing asked: no profession');
    for (const id of [open, done]) await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-443: a provider who asked to be reminded is told outside his hours, in his language, with how to reach the requester', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id, s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const makeProvider = async () => {
      const session = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
        service_ids: [Number(svc.id)], coverage_district_ids: [area.district_id] });
      // Off hours now (Saudi time): a one-hour window three hours from now.
      const hour = (new Date().getUTCHours() + 3 + 3) % 24;
      const pad = n => String(n).padStart(2, '0');
      await db.query('UPDATE provider_profiles SET work_from = ?, work_to = ? WHERE user_id = ?', [`${pad(hour)}:00`, `${pad(hour)}:30`, session.user.id]);
      return session;
    };
    const asked = await makeProvider();
    const quiet = await makeProvider();
    await db.query("UPDATE users SET ui_lang = 'en' WHERE id = ?", [asked.user.id]);
    await api('/users/me', { method: 'PUT', token: asked.token, body: { request_alerts: 1 } });
    assert.equal(Number((await api('/auth/me', { token: asked.token })).user?.request_alerts ?? (await api('/auth/me', { token: asked.token })).request_alerts), 1);
    await api('/users/me', { method: 'PUT', token: quiet.token, body: { request_alerts: 'x' }, expected: 400 });
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await api('/users/me', { method: 'PUT', token: owner.token, body: { share_whatsapp: 1 } });
    const id = Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'Fix the AC', description: 'تجربة التذكير', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    let notice = null;
    // The notices go out after the request's translation, to every provider in the area one after another;
    // on a busy test machine that took over 3 seconds (CI run 45161458770), so allow up to 15.
    for (let i = 0; i < 150 && !notice; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      notice = await db.queryOne("SELECT title, body FROM notifications WHERE user_id = ? AND type = 'request_new' ORDER BY id DESC LIMIT 1", [asked.user.id]);
    }
    assert.ok(notice, 'the provider is told, outside his hours');
    assert.equal(notice.title, 'New request in your profession');
    assert.match(notice.body, /Fix the AC/);
    assert.match(notice.body, /chat or WhatsApp/, 'how to reach the requester: chat and WhatsApp (shown), not a call');
    // AYK-508: the notice names the profession and the area, in the provider's language.
    assert.match(notice.body, /Profession: .+ — Area: .+/, 'the profession and the area are in the notice');
    // AYK-456: every provider of the profession in the area is told, at any hour, unless he turned notices off.
    let quietTold = null;
    for (let i = 0; i < 150 && !quietTold; i += 1) {
      quietTold = await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [quiet.user.id]);
      if (!quietTold) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(quietTold, 'outside his hours: told as well');
    const off = await makeProvider();
    await api('/users/me', { method: 'PUT', token: off.token, body: { request_alerts_off: 1 } });
    const paused = await makeProvider();
    await db.query("UPDATE provider_profiles SET availability_status = 'paused' WHERE user_id = ?", [paused.user.id]);
    const second = Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'Second one', description: 'تجربة الإيقاف', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    let told = null;
    for (let i = 0; i < 150 && !told; i += 1) { await new Promise(resolve => setTimeout(resolve, 100)); told = await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND link = ?", [quiet.user.id, `/requests/${second}`]); }
    assert.ok(told, 'the notice opens the request');
    assert.ok(!(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [off.user.id])), 'turned off: not told');
    assert.ok(!(await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [paused.user.id])), 'paused: not told');
    await db.query('DELETE FROM requests WHERE id = ?', [second]);
    await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-447: a requester with no request picks sections, and «مشابه لطلبي» follows them', async () => {
    const area = await simpleArea();
    const cats = await db.query('SELECT id FROM categories WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 2');
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const post = async categoryId => Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'طلب أقسام', description: 'تجربة الأقسام', category_id: Number(categoryId), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    const first = await post(cats[0].id);
    const second = await post(cats[1].id);
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    const fresh = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const board = async () => (await (await fetch(`${base}/requests/nearby?board=1&as=requester&f_prof=1&limit=100`, { headers: { Authorization: `Bearer ${fresh.token}` } })).json());
    let result = await board();
    assert.equal(result.meta.board.has_profession, false, 'nothing asked yet');
    await api('/users/me', { method: 'PUT', token: fresh.token, body: { interest_category_ids: [999999999] }, expected: 400 });
    await api('/users/me', { method: 'PUT', token: fresh.token, body: { interest_category_ids: 'x' }, expected: 400 });
    await api('/users/me', { method: 'PUT', token: fresh.token, body: { interest_category_ids: [Number(cats[1].id)] } });
    result = await board();
    assert.equal(result.meta.board.has_profession, true);
    assert.equal(result.meta.board.my_interests, 1);
    assert.equal(result.meta.board.fallback, false);
    const ids = result.data.map(row => Number(row.id));
    assert.ok(ids.includes(second) && !ids.includes(first), 'only the chosen section');
    const providers = await (await fetch(`${base}/providers/matching?board=1&f_prof=1`, { headers: { Authorization: `Bearer ${fresh.token}` } })).json();
    assert.equal(providers.data.board.my_interests, 1);
    await api('/users/me', { method: 'PUT', token: fresh.token, body: { interest_category_ids: [] } });
    assert.equal((await board()).meta.board.has_profession, false, 'cleared');
    for (const id of [first, second]) await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-450: an account that is both looks for providers by what it asked for, not by its own profession', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const both = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await api('/users/me/role', { method: 'PUT', token: both.token, body: { role: 'both', quick: true, service_ids: [Number(svc.id)] } });
    const meta = async q => (await (await fetch(`${base}/providers/matching?board=1${q}`, { headers: { Authorization: `Bearer ${both.token}` } })).json()).data.board;
    assert.equal((await meta('&as=requester')).has_profession, false, 'nothing asked yet: «مشابه لطلبي» needs a choice');
    assert.equal((await meta('')).has_profession, true, 'without as=requester his own profession still counts (old callers)');
  });

  test('AYK-454: my own open request is on my home board, first', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const me = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query("UPDATE settings SET setting_value = 'false' WHERE setting_key = 'marketplace_restrict_views'");
    const id = Number((await api('/requests', { method: 'POST', token: me.token, expected: 201, body: {
      title: 'طلبي أنا', description: 'يظهر لي', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    const rows = await api('/requests/nearby?board=1&as=requester&limit=30', { token: me.token });
    assert.equal(Number(rows[0].id), id, 'first on my board');
    const other = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    assert.ok((await api('/requests/nearby?board=1&as=requester&limit=100', { token: other.token })).some(row => Number(row.id) === id), 'everyone sees it');
    await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-458: the admin area\'s bell shows only administration notices; the site never shows them', async () => {
    const area = await simpleArea();
    const me = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query(`INSERT INTO notifications (user_id, type, title, body, link, channel) VALUES (?, 'support_new', 'admin one', '', '/admin/support/1', 'in_app'), (?, 'request_new', 'site one', '', '/requests/1', 'in_app')`, [me.user.id, me.user.id]);
    const read = async q => (await (await fetch(`${base}/notifications${q}`, { headers: { Authorization: `Bearer ${me.token}` } })).json());
    const site = await read('');
    assert.deepEqual(site.data.map(n => n.title), ['site one']);
    assert.equal(site.meta.unread, 1);
    const admin = await read('?scope=admin');
    assert.deepEqual(admin.data.map(n => n.title), ['admin one']);
    assert.equal(admin.meta.unread, 1);
    await fetch(`${base}/notifications/read-all?scope=admin`, { method: 'PUT', headers: { Authorization: `Bearer ${me.token}` } });
    assert.equal((await read('?scope=admin')).meta.unread, 0);
    assert.equal((await read('')).meta.unread, 1, 'reading the admin notices leaves the site ones');
  });

  test('AYK-461: no name given: «عضو» and the account number, never the phone; an internal six-digit key never sent', async () => {
    const area = await simpleArea();
    const session = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const row = await db.queryOne('SELECT full_name, referral_code, internal_key, phone FROM users WHERE id = ?', [session.user.id]);
    assert.equal(row.full_name, `عضو ${row.referral_code}`);
    assert.ok(!row.full_name.includes(String(row.phone).slice(-4)) || String(row.referral_code).includes(String(row.phone).slice(-4)), 'not from the phone');
    assert.match(row.internal_key, /^[0-9]{6}$/);
    const other = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    assert.notEqual((await db.queryOne('SELECT internal_key FROM users WHERE id = ?', [other.user.id])).internal_key, row.internal_key);
    const me = await (await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${session.token}` } })).text();
    assert.ok(!me.includes('internal_key') && !me.includes(row.internal_key), 'never sent');
    const pub = await (await fetch(`${base}/users/${session.user.id}`)).text();
    assert.ok(!pub.includes('internal_key'), 'never sent publicly');
    assert.equal(JSON.stringify(session).includes('internal_key'), false, 'not in the sign-up answer');
  });

  test('AYK-467: a visitor filters requests and providers by region', async () => {
    const area = await simpleArea();
    const region = await db.queryOne('SELECT COALESCE(c.region_id, g.region_id) AS id FROM cities c LEFT JOIN governorates g ON g.id = c.governorate_id WHERE c.id = ?', [area.city_id]);
    const other = await db.queryOne('SELECT id FROM regions WHERE id <> ? ORDER BY id LIMIT 1', [region.id]);
    const svc = await db.queryOne('SELECT s.id, s.category_id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const id = Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: {
      title: 'طلب بالمنطقة', description: 'تجربة المنطقة', category_id: Number(svc.category_id), city_id: area.city_id, district_id: area.district_id, latitude: 24.7136, longitude: 46.6753 } })).id);
    const inRegion = await api(`/requests/nearby?status=open&limit=100&region_id=${region.id}`);
    assert.ok(inRegion.some(row => Number(row.id) === id), 'in its region');
    const elsewhere = await api(`/requests/nearby?status=open&limit=100&region_id=${other.id}`);
    assert.ok(!elsewhere.some(row => Number(row.id) === id), 'not in another region');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(svc.id)], coverage_district_ids: [area.district_id] });
    const here = await api(`/providers/matching?scope=all&region_id=${region.id}`);
    assert.ok(here.providers.some(p => Number(p.id) === Number(provider.user.id)), 'provider in his region');
    const there = await api(`/providers/matching?scope=all&region_id=${other.id}`);
    assert.ok(!there.providers.some(p => Number(p.id) === Number(provider.user.id)), 'not in another region');
    // AYK-475 (the owner: «يستطيع اختيار أكثر من منطقة وأكثر من مهنة»): several regions and professions.
    const otherCat = await db.queryOne('SELECT id FROM categories WHERE id <> ? ORDER BY id LIMIT 1', [svc.category_id]);
    const both = await api(`/requests/nearby?status=open&limit=100&region_ids=${other.id},${region.id}&category_ids=${otherCat.id},${svc.category_id}`);
    assert.ok(both.some(row => Number(row.id) === id), 'found among several regions and professions');
    const wrongCats = await api(`/requests/nearby?status=open&limit=100&region_ids=${region.id}&category_ids=${otherCat.id}`);
    assert.ok(!wrongCats.some(row => Number(row.id) === id), 'not under another profession');
    const many = await api(`/providers/matching?scope=all&region_ids=${other.id},${region.id}&category_ids=${otherCat.id},${svc.category_id}`);
    assert.ok(many.providers.some(p => Number(p.id) === Number(provider.user.id)), 'provider among several regions and professions');
    const notHis = await api(`/providers/matching?scope=all&region_ids=${other.id}&category_ids=${otherCat.id},${svc.category_id}`);
    assert.ok(!notHis.providers.some(p => Number(p.id) === Number(provider.user.id)), 'not when his region is not picked');
    await api('/providers/matching?scope=all&region_ids=1,x', { expected: 400 });
    await api('/requests/nearby?status=open&category_ids=1,x', { expected: 422 });
    await api('/providers/matching?scope=all&region_id=abc', { expected: 400 });
    await db.query('DELETE FROM requests WHERE id = ?', [id]);
  });

  test('AYK-480: any signed-in request marks the account seen, and «متصل» means seen in the last two minutes', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(svc.id)], coverage_district_ids: [area.district_id] });
    const id = Number(provider.user.id);
    const presence = async () => {
      const list = await api(`/providers/matching?scope=all&region_id=${(await db.queryOne('SELECT COALESCE(c.region_id, g.region_id) AS id FROM cities c LEFT JOIN governorates g ON g.id = c.governorate_id WHERE c.id = ?', [area.city_id])).id}`);
      return list.providers.find(p => Number(p.id) === id)?.availability;
    };
    // Gone since yesterday: not connected, with the time he was last seen.
    await db.query("UPDATE users SET is_online = 0, last_seen_at = CURRENT_TIMESTAMP - INTERVAL '1 day' WHERE id = ?", [id]);
    let state = await presence();
    assert.equal(state.present, false);
    assert.ok(state.last_seen_at, 'the last seen time is given');
    // He uses the app through ordinary requests (no live connection): seen now.
    await api('/auth/me', { token: provider.token });
    let seen = null;
    for (let i = 0; i < 30 && !seen; i += 1) {
      seen = await db.queryOne("SELECT id FROM users WHERE id = ? AND last_seen_at > CURRENT_TIMESTAMP - INTERVAL '1 minute'", [id]);
      if (!seen) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(seen, 'a signed-in request marks him seen');
    state = await presence();
    assert.equal(state.present, true, 'seen within two minutes counts as connected');
    assert.equal(state.last_seen_at, undefined);
    // Ten minutes ago: not connected, and the time is that one.
    await db.query("UPDATE users SET last_seen_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes' WHERE id = ?", [id]);
    state = await presence();
    assert.equal(state.present, false);
    assert.ok(Date.now() - new Date(state.last_seen_at).getTime() < 11 * 60 * 1000 && Date.now() - new Date(state.last_seen_at).getTime() > 9 * 60 * 1000, 'about ten minutes ago');
  });

  test('AYK-481: the administration switches «متصل / آخر ظهور», «متاح للعمل» and the notices requirement', async () => {
    const area = await simpleArea();
    const svc = await db.queryOne('SELECT s.id FROM services s WHERE s.is_active = 1 AND s.deleted_at IS NULL ORDER BY s.id LIMIT 1');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(svc.id)], coverage_district_ids: [area.district_id] });
    const id = Number(provider.user.id);
    const set = async (key, value) => { await db.query("UPDATE settings SET setting_value = ? WHERE setting_key = ?", [value, key]); await new Promise(resolve => setTimeout(resolve, 700)); };
    const status = async () => (await api(`/users/${id}`)).provider.availability;
    try {
      await db.query("UPDATE users SET is_online = 0, last_seen_at = CURRENT_TIMESTAMP - INTERVAL '3 hours' WHERE id = ?", [id]);
      // No channel for his notices: his schedule is open but he is not «available for work».
      await db.query('DELETE FROM push_subscriptions WHERE user_id = ?', [id]);
      await db.query('DELETE FROM native_push_tokens WHERE user_id = ?', [id]);
      // AYK-483: by default «available for work» follows the schedule exactly, with or without a channel.
      let a = await status();
      assert.equal(a.state, 'available', 'the requirement is off by default');
      assert.equal(a.alerts, false);
      await set('availability_needs_alerts', 'true');
      a = await status();
      assert.equal(a.state, 'no_alerts'); assert.equal(a.alerts, false);
      assert.equal(a.present, false); assert.ok(a.last_seen_at, 'last seen is shown');
      // He turns his notices on: available.
      await db.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')", [id, `https://push.test.invalid/s${id}`]);
      a = await status(); assert.equal(a.state, 'available'); assert.equal(a.alerts, true);
      // The requirement switched off: the schedule alone decides.
      await db.query('DELETE FROM push_subscriptions WHERE user_id = ?', [id]);
      await set('availability_needs_alerts', 'false');
      a = await status(); assert.equal(a.state, 'available');
      // «متصل / آخر ظهور» switched off: neither is sent, in lists, profiles and chats.
      await set('presence_visible', 'false');
      a = await status(); assert.equal(a.present, undefined); assert.equal(a.last_seen_at, undefined);
      const settings = await api('/settings/public');
      assert.ok([false, 'false', 0, '0'].includes(settings.presence_visible), 'the client is told');
    } finally {
      await set('presence_visible', 'true'); await set('availability_visible', 'true'); await set('availability_needs_alerts', 'false');
    }
    const back = await status(); assert.equal(back.state, 'available', 'back to the default: the schedule alone'); assert.equal(back.present, false);
  });

  test('AYK-484: a provider who paused or is on leave is told of new requests only if he chose to be', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const make = () => simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const resting = await make(); const chosen = await make(); const mutedAway = await make(); const working = await make();
    for (const p of [resting, chosen, mutedAway]) await api('/users/me/provider', { method: 'PUT', token: p.token, body: { availability_status: 'paused' } });
    await api('/users/me', { method: 'PUT', token: chosen.token, body: { notify_while_away: 1 } });
    await api('/users/me', { method: 'PUT', token: mutedAway.token, body: { notify_while_away: 1, request_alerts_off: 1 } });
    await api('/users/me', { method: 'PUT', token: resting.token, body: { notify_while_away: 'x' }, expected: 400 });
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await api('/requests', { method: 'POST', token: client.token, expected: 201, body: { title: 'تسريب', description: 'اختبار التنبيه أثناء الراحة', category_id: service.category_id } });
    const told = async user => { for (let i = 0; i < 150; i += 1) { if (await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [user.user.id])) return true; await new Promise(resolve => setTimeout(resolve, 100)); } return false; };
    assert.ok(await told(working), 'a working provider is told');
    assert.ok(await told(chosen), 'a paused provider who chose to be told is told');
    assert.ok(!await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [resting.user.id]), 'a paused provider who did not choose is not told');
    assert.ok(!await db.queryOne("SELECT id FROM notifications WHERE user_id = ? AND type = 'request_new'", [mutedAway.user.id]), 'turning the notices off wins');
  });

  test('AYK-488: «أعمالي» and «طلباتي» hold only what is the account\'s own; a bare tap on a request is not a task', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const make = () => simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const tapper = await make(); const worker = await make(); const stranger = await make();
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const other = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const post = async client => Number((await api('/requests', { method: 'POST', token: client.token, expected: 201, body: { title: 'طلب للاختبار', description: 'اختبار أعمالي', category_id: service.category_id } })).id);
    const mine = await post(owner); const notMine = await post(other);
    const ids = list => (Array.isArray(list) ? list : []).map(item => Number(item.request_id ?? item.id));
    // «طلباتي»: only the account's own requests, whoever else posted and whatever the account contacted.
    assert.deepEqual(ids(await api('/requests/my?scope=active&limit=50', { token: owner.token })), [mine]);
    assert.deepEqual(ids(await api('/requests/my?scope=active&limit=50', { token: other.token })), [notMine]);
    assert.deepEqual(ids(await api('/requests/my?scope=active&limit=50', { token: tapper.token })), []);
    // A provider taps both requests: the chat opens (a contact), but «أعمالي» stays empty.
    await api(`/requests/${mine}/contact`, { method: 'POST', token: tapper.token });
    await api(`/requests/${notMine}/contact`, { method: 'POST', token: tapper.token });
    assert.deepEqual(ids(await api('/offers/my?scope=active&limit=50', { token: tapper.token })), [], 'only looked: not a task');
    assert.deepEqual(ids(await api('/requests/my?scope=active&limit=50', { token: tapper.token })), [], 'and not his request');
    // Another provider writes to the requester: that request is his task, and only that one.
    const opened = await api(`/requests/${mine}/contact`, { method: 'POST', token: worker.token });
    await api(`/chat/conversations/${opened.conversation_id}/messages`, { method: 'POST', token: worker.token, expected: 201, body: { content: 'السلام عليكم، أنا جاهز للعمل' } });
    assert.deepEqual(ids(await api('/offers/my?scope=active&limit=50', { token: worker.token })), [mine]);
    assert.deepEqual(ids(await api('/offers/my?scope=active&limit=50', { token: stranger.token })), [], 'a provider who did nothing has nothing');
    assert.deepEqual(ids(await api('/offers/my?scope=active&limit=50', { token: tapper.token })), [], 'the tapper still has nothing');
  });

  test('AYK-489: a hidden request gives no text through the translation link; the area counts leave out private direct requests', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const post = async () => Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: { title: 'طلب مخفي للاختبار', description: 'اختبار الترجمة', category_id: service.category_id } })).id);
    const id = await post();
    await api(`/requests/${id}/translation?lang=en`, { expected: 200 });
    await db.query('UPDATE requests SET hidden_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
    await api(`/requests/${id}/translation?lang=en`, { expected: 404 });
    await api(`/requests/${id}`, { expected: 404 });
    // A request sent to one provider only is not counted for everyone.
    const before = Number((await api(`/providers/my-market`, { token: provider.token })).categories?.find(c => Number(c.category_id) === Number(service.category_id))?.open_now || 0);
    const direct = await post();
    await db.query('UPDATE requests SET direct_provider_id = ? WHERE id = ?', [Number(provider.user.id) + 100000, direct]);
    const after = Number((await api(`/providers/my-market`, { token: provider.token })).categories?.find(c => Number(c.category_id) === Number(service.category_id))?.open_now || 0);
    assert.equal(after, before, 'a private direct request is not an open one for the others');
  });

  test('AYK-490: any provider may look at an open request, but only one of its profession and inside his coverage may contact its owner', async () => {
    const area = await simpleArea();
    const services = await db.query('SELECT DISTINCT ON (category_id) id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY category_id, id LIMIT 2');
    assert.equal(services.length, 2);
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const request = Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: { title: 'طلب للتواصل', description: 'اختبار شرط التواصل', category_id: services[0].category_id } })).id);
    const make = (service, districts) => simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: districts });
    const fits = await make(services[0], [area.district_id]);
    const wrongJob = await make(services[1], [area.district_id]);
    // He may look at it.
    await api(`/requests/${request}`, { token: wrongJob.token, expected: 200 });
    // …but is given no way to reach its owner: no contact numbers, and the page says so (can_contact).
    await api(`/requests/${request}`, { token: wrongJob.token, expected: 200 }).then(view => { assert.equal(view.can_contact, false); assert.equal(view.client_contact_phone, undefined); });
    assert.equal((await api(`/requests/${request}`, { token: fits.token })).can_contact, true);
    const row = list => list.find(item => Number(item.id) === Number(request));
    assert.equal(row(await api('/requests/nearby?limit=50', { token: wrongJob.token })).can_contact, false);
    // …but not write to its owner, and the reason is told.
    const say = async token => (await (await fetch(`${base}/requests/${request}/contact`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).json());
    const refused = await say(wrongJob.token);
    assert.equal(refused.success, false);
    assert.match(refused.message, /مهنتك/);
    await api('/offers', { method: 'POST', token: wrongJob.token, expected: 403, body: { request_id: request, price: 100, message: 'عرض' } });
    // Outside his coverage: another district of the city when he covers only one far from the request's.
    const other = area.districts.find(id => Number(id) !== Number(area.district_id));
    if (other) {
      const wrongArea = await make(services[0], [other]);
      const why = await say(wrongArea.token);
      assert.match(why.message, /تغطيتك/);
    }
    // Opening a chat about the request by the back door is refused the same way.
    await api('/chat/conversations', { method: 'POST', token: wrongJob.token, expected: 403, body: { user_id: owner.user.id, request_id: request } });
    // A provider the requester blocked is refused, in his profession and area as he is.
    const blocked = await make(services[0], [area.district_id]);
    await api(`/users/me/blocks/${blocked.user.id}`, { method: 'POST', token: owner.token, expected: 200 });
    await api(`/requests/${request}/contact`, { method: 'POST', token: blocked.token, expected: 403 });
    await api('/offers', { method: 'POST', token: blocked.token, expected: 403, body: { request_id: request, price: 100, message: 'عرض' } });
    await api('/chat/conversations', { method: 'POST', token: blocked.token, expected: 403, body: { user_id: owner.user.id, request_id: request } });
    // His own profession and area: allowed.
    await api(`/requests/${request}/contact`, { method: 'POST', token: fits.token, expected: 200 });
  });

  test('AYK-491: a hidden provider has no public page; «delete for me» leaves the unread count and the preview; the chat tabs are cut by the server', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const owner = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    await api(`/users/${provider.user.id}`, { expected: 200 });
    await db.query('UPDATE provider_profiles SET hidden_at = CURRENT_TIMESTAMP WHERE user_id = ?', [provider.user.id]);
    await api(`/users/${provider.user.id}`, { expected: 404 });
    await api(`/users/${provider.user.id}`, { token: provider.token, expected: 200 });
    await db.query('UPDATE provider_profiles SET hidden_at = NULL WHERE user_id = ?', [provider.user.id]);
    // A chat with two messages from the provider; the owner deletes one for himself.
    const request = Number((await api('/requests', { method: 'POST', token: owner.token, expected: 201, body: { title: 'طلب للمحادثة', description: 'اختبار الحذف لي', category_id: service.category_id } })).id);
    const opened = await api(`/requests/${request}/contact`, { method: 'POST', token: provider.token });
    for (const content of ['الأولى', 'الثانية']) await api(`/chat/conversations/${opened.conversation_id}/messages`, { method: 'POST', token: provider.token, expected: 201, body: { content } });
    const mine = async query => (await api(`/chat/conversations${query}`, { token: owner.token })).find(c => Number(c.id) === Number(opened.conversation_id));
    assert.equal(Number((await mine('')).unread_count), 2);
    const messages = await db.query('SELECT id FROM messages WHERE conversation_id = ? ORDER BY id', [opened.conversation_id]);
    await db.query('INSERT INTO message_hidden (message_id, user_id) VALUES (?, ?)', [messages[1].id, owner.user.id]);
    const after = await mine('');
    assert.equal(Number(after.unread_count), 1, 'a message deleted for me is not unread');
    assert.match(JSON.stringify(after.last_message), /الأولى/, 'and not the preview');
    assert.ok(await mine('?archived=0'), 'the active tab holds the open chat');
    assert.equal(await mine('?archived=1'), undefined, 'and the archive tab does not');
  });

  test('AYK-494: a provider who needs a subscription where he works and has none is left out of the list and the map, judged by his own city', async () => {
    const Setting = require('../models/Setting');
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const requester = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const listed = async () => (await api(`/providers/matching?scope=all&category_id=${service.category_id}`, { token: requester.token })).providers.some(p => Number(p.id) === Number(provider.user.id));
    const before = await Setting.get('subscriptions_enabled', '0');
    const rule = (await db.queryOne('INSERT INTO subscription_rules (city_id, category_id, is_free, is_active) VALUES (?, ?, 0, 1) RETURNING id', [area.city_id, service.category_id])).id;
    try {
      await Setting.set('subscriptions_enabled', '1');
      assert.equal(await listed(), false, 'needs a subscription in his own city and has none');
      assert.equal(await (async () => (await fetch(`${base}/providers/matching?scope=all&category_id=${service.category_id}`).then(r => r.json())).data.providers.some(p => Number(p.id) === Number(provider.user.id)))(), false, 'a visitor sees the same list');
    } finally {
      await Setting.set('subscriptions_enabled', String(before || '0'));
      await db.query('DELETE FROM subscription_rules WHERE id = ?', [rule]);
    }
    assert.equal(await listed(), true, 'with the rule off he is listed');
  });

  test('AYK-496: requests of a deleted or blocked account are not listed; a chat with one is not listed; the chat list says whether a next page exists', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const make = () => simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const owner = await make(); const watcher = await make();
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const post = async client => Number((await api('/requests', { method: 'POST', token: client.token, expected: 201, body: { title: 'طلب حساب سيحذف', description: 'اختبار القوائم', category_id: service.category_id } })).id);
    const id = await post(owner);
    const listed = async () => (await api('/requests/nearby?limit=100')).some(r => Number(r.id) === id);
    assert.equal(await listed(), true);
    // a chat with the owner (the provider writes to him)
    const chat = await api(`/requests/${id}/contact`, { method: 'POST', token: provider.token });
    await api(`/chat/conversations/${chat.conversation_id}/messages`, { method: 'POST', token: provider.token, expected: 201, body: { content: 'السلام عليكم' } });
    const chatPeers = async () => (await api('/chat/conversations', { token: provider.token })).map(c => Number((typeof c.other_user === 'string' ? JSON.parse(c.other_user) : c.other_user)?.id));
    assert.ok((await chatPeers()).includes(Number(owner.user.id)));
    // the page says whether another follows
    const response = await fetch(`${base}/chat/conversations?limit=1`, { headers: { Authorization: `Bearer ${provider.token}` } });
    assert.equal((await response.json()).meta.pagination.hasNext, false);
    await db.query('UPDATE users SET is_blocked = 1 WHERE id = ?', [owner.user.id]);
    assert.equal(await listed(), false, 'a blocked account\'s request is not offered');
    assert.ok(!(await chatPeers()).includes(Number(owner.user.id)), 'and its chat is not listed');
    await db.query('UPDATE users SET is_blocked = 0, deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [owner.user.id]);
    assert.equal(await listed(), false, 'a deleted account\'s request is not offered');
    assert.ok(watcher.token);
  });

  test('AYK-504: a hidden member vanishes from everything other people see (page, lists, offers, chats, requests) and comes back when shown', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id, category_id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const provider = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id, service_ids: [Number(service.id)], coverage_district_ids: [area.district_id] });
    const client = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    const boss = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', boss.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [boss.user.id]);
    const admin = require('../utils/jwt').sign({ id: boss.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });
    const post = async () => Number((await api('/requests', { method: 'POST', token: client.token, expected: 201, body: { title: 'طلب للإخفاء', description: 'اختبار إخفاء العضو', category_id: Number(service.category_id), service_id: Number(service.id), city_id: area.city_id, district_id: area.district_id } })).id);
    const requestId = await post();
    // the provider offers and chats with the requester
    const chat = await api(`/requests/${requestId}/contact`, { method: 'POST', token: provider.token });
    await api(`/chat/conversations/${chat.conversation_id}/messages`, { method: 'POST', token: provider.token, expected: 201, body: { content: 'السلام عليكم' } });
    const peers = async token => (await api('/chat/conversations', { token })).map(c => Number((typeof c.other_user === 'string' ? JSON.parse(c.other_user) : c.other_user)?.id));
    const offersSeen = async () => { const r = await api(`/offers/request/${requestId}`, { token: client.token }); return (Array.isArray(r) ? r : r.offers || []).some(o => Number(o.provider_id) === Number(provider.user.id)); };
    const inMatching = async () => (await api(`/providers/matching?category_ids=${service.category_id}&region_ids=${(await db.queryOne('SELECT COALESCE(c.region_id, g.region_id) AS id FROM cities c LEFT JOIN governorates g ON g.id = c.governorate_id WHERE c.id = ?', [area.city_id])).id}`).catch(() => ({ providers: [] }))).providers?.some(p => Number(p.id) === Number(provider.user.id));
    const providerPage = status => api(`/users/${provider.user.id}`, { expected: status });

    // before: everything shows
    await providerPage(200);
    assert.ok((await peers(client.token)).includes(Number(provider.user.id)));
    assert.equal(await offersSeen(), true);

    // hide the provider
    await api(`/users/${provider.user.id}/hide`, { method: 'POST', token: admin });
    assert.ok(await db.queryOne('SELECT 1 AS ok FROM users WHERE id = ? AND hidden_at IS NOT NULL', [provider.user.id]));
    await providerPage(404);
    assert.ok(!(await peers(client.token)).includes(Number(provider.user.id)), 'his chat is gone from the other side');
    assert.equal(await offersSeen(), false, 'his offer is gone from the requester\'s list');
    // his own account still works: he sees the chat and his own page
    assert.ok((await peers(provider.token)).includes(Number(client.user.id)));
    await api(`/users/${provider.user.id}`, { token: provider.token });
    // the administration still finds him, marked hidden
    const adminList = await api(`/users?search=${provider.user.referral_code || provider.user.id}&limit=50`, { token: admin });
    const mark = adminList.find(row => Number(row.id) === Number(provider.user.id));
    assert.ok(mark && mark.hidden_at, 'the administration list shows him with the hidden mark');
    assert.ok((await api('/users?visibility=hidden&limit=100', { token: admin })).some(row => Number(row.id) === Number(provider.user.id)));
    assert.ok(!(await api('/users?visibility=shown&limit=100', { token: admin })).some(row => Number(row.id) === Number(provider.user.id)));

    // hide the requester: his request is not offered, and the provider's chat with him is gone
    const listed = async () => (await api('/requests/nearby?limit=100')).some(r => Number(r.id) === requestId);
    assert.equal(await listed(), true);
    await api(`/users/${provider.user.id}/show`, { method: 'POST', token: admin });
    await api(`/users/${client.user.id}/hide`, { method: 'POST', token: admin });
    assert.equal(await listed(), false, 'a hidden requester\'s request is not offered');
    assert.ok(!(await peers(provider.token)).includes(Number(client.user.id)), 'a chat with a hidden member is not listed');

    // show both again: everything comes back
    await api(`/users/${client.user.id}/show`, { method: 'POST', token: admin });
    await providerPage(200);
    assert.ok((await peers(client.token)).includes(Number(provider.user.id)));
    assert.equal(await offersSeen(), true);
    assert.equal(await listed(), true);
    // only the administration may do it, and an unknown account is a 404
    await api(`/users/${provider.user.id}/hide`, { method: 'POST', token: client.token, expected: 403 });
    await api('/users/99999999/hide', { method: 'POST', token: admin, expected: 404 });
    assert.ok(await inMatching() !== undefined);
  });

  test('AYK-505: districts the administration edited or added survive an update (migrations run again) and a new migration run', async () => {
    const area = await simpleArea();
    const boss = await simpleRegister({ role: 'client', city_id: area.city_id, district_id: area.district_id });
    await db.query('UPDATE users SET role = ?, is_super_admin = 1 WHERE id = ?', ['admin', boss.user.id]);
    const account = await db.queryOne('SELECT auth_version FROM users WHERE id = ?', [boss.user.id]);
    const admin = require('../utils/jwt').sign({ id: boss.user.id, role: 'admin', auth_version: Number(account.auth_version || 0) });
    // the owner edits a district's name and adds a new district
    const existingId = area.districts[0];
    const renamed = await api(`/districts/${existingId}`, { method: 'PUT', token: admin, body: { name_ar: 'حي معدّل بيد المالك', name_en: 'Owner Edited District' } });
    const added = await api('/districts', { method: 'POST', token: admin, expected: 201, body: { city_id: area.city_id, name_ar: 'حي أضافه المالك', name_en: 'Owner Added District', latitude: 24.7, longitude: 46.7 } });
    const newId = Number(added.id);
    assert.ok(newId > 0 && renamed);
    const state = async () => ({ edited: await db.queryOne('SELECT name_ar, name_en FROM districts WHERE id = ?', [existingId]), added: await db.queryOne('SELECT name_ar, name_en, city_id FROM districts WHERE id = ?', [newId]) });
    const before = await state();
    assert.equal(before.edited.name_ar, 'حي معدّل بيد المالك');
    // an update: the app starts and applies the migrations again (nothing is pending, so nothing changes)
    const install = require('../services/installService');
    const first = await install.runMigrationsFromEnv();
    const second = await install.runMigrationsFromEnv();
    assert.equal(first.applied.length, 0, 'every migration is already recorded, so none runs again');
    assert.equal(second.applied.length, 0);
    assert.deepEqual(await state(), before, 'the edited and the added district are exactly as the owner left them');
    // a forced re-run of every migration file must not undo the owner's edits either
    await db.query('DELETE FROM schema_migrations');
    const all = await install.runMigrationsFromEnv();
    assert.ok(all.applied.length > 100, 'all migrations ran again');
    const after = await state();
    assert.equal(after.edited.name_ar, 'حي معدّل بيد المالك', 'a full re-run keeps the edited name');
    assert.equal(after.edited.name_en, 'Owner Edited District', 'and the edited English name');
    assert.ok(after.added && after.added.name_ar === 'حي أضافه المالك', 'and the added district');
  });

  test('simple provider signup rejects missing services, missing coverage and districts of another city before creating an account', async () => {
    const area = await simpleArea();
    const service = await db.queryOne('SELECT id FROM services WHERE is_active = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const otherCity = await db.queryOne('SELECT id FROM districts WHERE city_id <> 9 AND is_active = 1 ORDER BY id LIMIT 1');
    const account = { role: 'provider', city_id: area.city_id, district_id: area.district_id };
    const countBefore = Number((await db.queryOne('SELECT COUNT(*) AS total FROM users')).total);
    for (const fields of [
      { coverage_district_ids: area.districts.slice(0, 1) },
      { service_ids: [], coverage_district_ids: area.districts.slice(0, 1) },
      { service_ids: [Number(service.id)] },
      { service_ids: [Number(service.id)], coverage_district_ids: [] },
      { service_ids: [Number(service.id)], coverage_district_ids: [Number(otherCity.id)] },
      { service_ids: [Number(service.id)], coverage_district_ids: ['x'] },
    ]) await simpleRegister({ ...account, ...fields }, 400);
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS total FROM users')).total), countBefore);
  });

  // AYK-029: vacations, pause/resume, working days and hours, shown in search.
  test('provider availability is saved, validated, computed in Saudi time and shown in search', async () => {
    const { availability, localNow } = require('../utils/providerAvailability');
    const at = iso => new Date(iso);
    assert.equal(availability({ work_from: '08:00', work_to: '17:00' }, at('2026-10-28T15:30:00Z')).state, 'off_hours');
    assert.equal(availability({ work_from: '20:00', work_to: '02:00' }, at('2026-10-28T20:30:00Z')).state, 'available');
    assert.equal(availability({ work_days: '0,1' }, at('2026-10-28T10:00:00Z')).state, 'off_day');
    assert.equal(availability({ availability_status: 'paused', vacation_from: '2026-01-01', vacation_to: '2026-01-02' }).state, 'paused');

    const area = await simpleArea();
    const categories = await db.query(`SELECT DISTINCT ON (s.category_id) s.id, s.category_id FROM services s JOIN categories c ON c.id = s.category_id
      WHERE s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL ORDER BY s.category_id, s.id LIMIT 2`);
    const session = await simpleRegister({ role: 'provider', city_id: area.city_id, district_id: area.district_id,
      service_ids: categories.map(row => Number(row.id)), coverage_district_ids: area.districts.slice(0, 1) });
    // AYK-481: «available» also needs a channel for his notices.
    await db.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')", [session.user.id, `https://push.test.invalid/${session.user.id}`]);
    const update = (body, expected = 200) => api('/users/me/provider', { method: 'PUT', token: session.token, body, expected });
    const state = async () => (await api(`/users/${session.user.id}`)).provider.availability.state;
    const search = async (query = '') => (await api(`/providers/nearby?lat=24.7136&lon=46.6753&radius_km=5${query}`)).providers
      .find(row => Number(row.id) === Number(session.user.id));

    await update({ location_mode: 'fixed', fixed_latitude: 24.7136, fixed_longitude: 46.6753, show_location_on_map: 1 });
    assert.equal(await state(), 'available');
    // Search by the provider's SECOND profession still finds them.
    assert.ok(await search(`&category_id=${categories[1].category_id}`));

    await update({ availability_status: 'paused' });
    assert.equal(await state(), 'paused');
    assert.equal((await search()).availability.state, 'paused');
    assert.equal(await search('&available=1'), undefined);

    const today = localNow().date;
    const shift = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
    await update({ availability_status: 'active', vacation_from: shift(-1), vacation_to: shift(1) });
    const onVacation = (await api(`/users/${session.user.id}`)).provider.availability;
    assert.equal(onVacation.state, 'vacation');
    assert.equal(onVacation.until, shift(1));
    await update({ vacation_from: shift(-5), vacation_to: shift(-2) });
    assert.equal(await state(), 'available', 'a past vacation is ignored');

    await update({ work_days: [0, 1, 2, 3, 4, 5, 6], work_from: '08:00', work_to: '22:00' });
    const saved = await db.queryOne('SELECT work_days, work_from, work_to FROM provider_profiles WHERE user_id = ?', [session.user.id]);
    assert.deepEqual(saved, { work_days: null, work_from: '08:00', work_to: '22:00' });
    await update({ work_days: [5, 6, 5], work_from: '', work_to: '' });
    assert.deepEqual(await db.queryOne('SELECT work_days, work_from, work_to FROM provider_profiles WHERE user_id = ?', [session.user.id]),
      { work_days: '5,6', work_from: null, work_to: null });

    for (const body of [
      { availability_status: 'sleeping' }, { vacation_from: shift(2), vacation_to: shift(1) }, { vacation_from: '2026-13-01', vacation_to: '2026-13-02' },
      { vacation_from: shift(1) }, { work_from: '25:00', work_to: '10:00' }, { work_from: '09:00' }, { work_from: '09:00', work_to: '09:00' },
      { work_days: [7] }, { work_days: [] }, { work_days: 'sun' },
    ]) await update(body, 400);
  });

  // AYK-016: with an active SMS provider, sign-up and "forgot password" need a phone code.
  test('an active SMS provider requires a 4-digit code for simple sign-up and resets passwords by phone', async () => {
    const ApiIntegration = require('../models/ApiIntegration');
    const integration = await ApiIntegration.create({ type: 'sms', provider: 'taqnyat', label: 'test',
      credentials: { token: 'test-token', sender: 'AyKhidma' }, is_enabled: 1, is_primary: 1 });
    const sent = [];
    const originalFetch = global.fetch;
    global.fetch = async (url, options) => {
      if (String(url).startsWith('https://api.taqnyat.sa/')) {
        sent.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ messageId: sent.length }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url, options);
    };
    const lastCode = () => /(\d{4})/.exec(sent.at(-1).body)[1];
    const wrongCode = () => (lastCode() === '0000' ? '1111' : '0000');
    const sendCode = (body, expected = 200) => api('/auth/phone-code', { method: 'POST', body, expected });
    try {
      const area = await simpleArea();
      const phone = phoneIdentity();
      const account = { role: 'client', phone, city_id: area.city_id, district_id: area.district_id };

      await simpleRegister(account, 400);
      // A mistyped number (11 digits) is refused with a clear reason before any SMS is sent.
      const sentBefore = sent.length;
      await sendCode({ phone: '05489999968', purpose: 'signup' }, 400);
      assert.equal(sent.length, sentBefore);
      const result = await sendCode({ phone, purpose: 'signup' });
      assert.equal(result.required, true);
      assert.equal(result.length, 4);
      assert.deepEqual(sent.at(-1).recipients, ['966' + phone.slice(1)]);
      await sendCode({ phone, purpose: 'signup' }, 429);
      await simpleRegister({ ...account, phone_code: wrongCode() }, 400);
      const session = await simpleRegister({ ...account, phone_code: lastCode() });
      const saved = await db.queryOne('SELECT is_verified, phone_verified_at FROM users WHERE id = ?', [session.user.id]);
      assert.equal(Number(saved.is_verified), 1);
      assert.ok(saved.phone_verified_at);
      await sendCode({ phone, purpose: 'signup' }, 409);
      // The sign-up form checks the number as soon as the field loses focus.
      const check = body => api('/auth/phone-check', { method: 'POST', body });
      assert.deepEqual(await check({ phone }), { valid: true, available: false });
      assert.deepEqual(await check({ phone: '966' + phone.slice(1) }), { valid: true, available: false });
      assert.deepEqual(await check({ phone: '05489999968' }), { valid: false });
      assert.deepEqual(await check({ phone: phoneIdentity() }), { valid: true, available: true });

      await db.query('DELETE FROM auth_rate_limits');
      const before = sent.length;
      await sendCode({ phone: phoneIdentity(), purpose: 'reset' });
      assert.equal(sent.length, before, 'an unknown number gets no message but the same answer');
      await sendCode({ phone, purpose: 'reset' });
      const code = lastCode();
      await api('/auth/reset-password', { method: 'POST', body: { phone, code: wrongCode(), password: '9876' }, expected: 400 });
      await api('/auth/reset-password', { method: 'POST', body: { phone, code, password: '9876' } });
      await api('/auth/me', { token: session.token, expected: 401 });
      await api('/auth/login', { method: 'POST', body: { identifier: phone, password: '9876' } });
      // AYK-358: a number pasted from WhatsApp or the contacts («\u202A+966 5x xxx xxxx\u202C»,
      // Arabic digits, 5xxxxxxxx) signs in to the same account.
      const intl = `+966 ${phone.slice(1, 3)} ${phone.slice(3, 6)} ${phone.slice(6)}`;
      const arabic = phone.replace(/\d/g, d => String.fromCharCode(0x0660 + Number(d)));
      for (const pasted of [`\u202A${intl}\u202C`, `\u200E${phone}`, arabic, phone.slice(1), `00966${phone.slice(1)}`]) {
        await db.query('DELETE FROM auth_rate_limits');
        const signed = await api('/auth/login', { method: 'POST', body: { identifier: pasted, password: '9876' } });
        assert.equal(Number(signed.user.id), Number(session.user.id), `pasted form ${JSON.stringify(pasted)}`);
      }
      // A client also gets a permanent customer number, accepted at sign-in in any letter case.
      assert.match(session.user.referral_code, /^\d{2,6}$/);
      const byNumber = await api('/auth/login', { method: 'POST', body: { identifier: session.user.referral_code, password: '9876' } });
      assert.equal(Number(byNumber.user.id), Number(session.user.id));
      // AYK-353: an account's old letter code still signs in, in any letter case.
      await db.query('UPDATE users SET legacy_referral_code = ? WHERE id = ?', ['QX77', session.user.id]);
      const byOld = await api('/auth/login', { method: 'POST', body: { identifier: 'qx77', password: '9876' } });
      assert.equal(Number(byOld.user.id), Number(session.user.id));
      await api('/auth/reset-password', { method: 'POST', body: { phone, code, password: '5555' }, expected: 400 });

      // A requester signs up with a password and the phone code; a code sent by SMS also signs in.
      await db.query('DELETE FROM auth_rate_limits');
      const quick = phoneIdentity();
      await sendCode({ phone: quick, purpose: 'signup' });
      const quickSession = await simpleRegister({ role: 'client', phone: quick, city_id: area.city_id, district_id: area.district_id, phone_code: lastCode() });
      const beforeLogin = sent.length;
      await sendCode({ phone: phoneIdentity(), purpose: 'login' });
      assert.equal(sent.length, beforeLogin, 'an unknown number gets no sign-in code');
      await sendCode({ phone: quick, purpose: 'login' });
      await api('/auth/login', { method: 'POST', body: { identifier: quick, phone_code: wrongCode() }, expected: 401 });
      await db.query('DELETE FROM phone_codes WHERE phone = ? AND purpose = ?', [quick, 'login']);
      await db.query('DELETE FROM auth_rate_limits');
      await sendCode({ phone: quick, purpose: 'login' });
      const byCode = await api('/auth/login', { method: 'POST', body: { identifier: quick, phone_code: lastCode() } });
      assert.equal(Number(byCode.user.id), Number(quickSession.user.id));
      await api('/auth/login', { method: 'POST', body: { identifier: quick, phone_code: lastCode() }, expected: 401 });
    } finally {
      global.fetch = originalFetch;
      await db.query('DELETE FROM api_integrations WHERE id = ?', [integration.id]);
    }
    // Without a provider, sign-up needs no code and recovery says it is unavailable.
    await db.query('DELETE FROM auth_rate_limits');
    assert.deepEqual(await sendCode({ phone: phoneIdentity(), purpose: 'signup' }), { required: false });
    await sendCode({ phone: phoneIdentity(), purpose: 'reset' }, 503);
  });

  test('concurrent signups with one fresh username create exactly one account and return a field conflict to the loser', async () => {
    const username = identity();
    const attempts = [
      { username, full_name: 'الطلب المتزامن الأول', password: `FirstRace-${crypto.randomBytes(8).toString('hex')}`, role: 'client' },
      { username, full_name: 'الطلب المتزامن الثاني', password: `SecondRace-${crypto.randomBytes(8).toString('hex')}`, role: 'provider' },
    ];
    const responses = await Promise.all(attempts.map(registrationAttempt));
    assert.deepEqual(responses.map(response => response.status).sort((a, b) => a - b), [201, 409]);
    const winnerIndex = responses.findIndex(response => response.status === 201);
    const loserIndex = 1 - winnerIndex;
    const winner = responses[winnerIndex];
    const loser = responses[loserIndex];
    assert.equal(loser.result.success, false);
    assert.deepEqual(loser.result.errors.map(error => error.field), ['username']);
    assert.equal(loser.result.message, loser.result.errors[0].message);
    const rows = await db.query('SELECT id, full_name, role, password_hash FROM users WHERE username = ?', [username]);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].id), Number(winner.result.data.user.id));
    assert.equal(rows[0].full_name, attempts[winnerIndex].full_name);
    assert.equal(rows[0].role, attempts[winnerIndex].role);
    assert.equal(await comparePassword(attempts[winnerIndex].password, rows[0].password_hash), true);
    assert.equal(await comparePassword(attempts[loserIndex].password, rows[0].password_hash), false);
  });
}
