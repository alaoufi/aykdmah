// Only a newly created disposable localhost database is used by this suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

if (process.env.AYK_SECURITY_VERIFICATION_POLICY_TEST !== '1') {
  test('verification policy integration (set AYK_SECURITY_VERIFICATION_POLICY_TEST=1)', { skip: true }, () => {});
} else {
  const databaseName = `ayk_test_verificationpolicy_${crypto.randomBytes(10).toString('hex')}`;
  const port = Number(process.env.AYK_TEST_PORT || '55432');
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid localhost test port');
  Object.assign(process.env, {
    NODE_ENV: 'test', AUTO_MIGRATE: 'false', API_RATE_LIMIT: '10000',
    DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_NAME: databaseName,
    DB_USER: 'postgres', DB_PASSWORD: '', DATABASE_URL: '', DIRECT_DATABASE_URL: '', DB_SSL: 'false',
    BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: '', ENCRYPTION_KEY: '',
    MAIL_HOST: '', MAIL_USER: '', MAIL_PASSWORD: '', MAIL_FROM: '',
    WHATSAPP_PROVIDER: '', WHATSAPP_TOKEN: '', WHATSAPP_FROM: '',
    PAYMENT_PROVIDER: '', PAYMENT_SECRET_KEY: '', PAYMENT_PUBLIC_KEY: '', PAYMENT_WEBHOOK_SECRET: '',
    PUSH_PUBLIC_KEY: '', PUSH_PRIVATE_KEY: '', GOOGLE_MAPS_API_KEY: '',
    JWT_SECRET: crypto.randomBytes(48).toString('hex'), JWT_EXPIRES_IN: '1h',
    APP_URL: 'http://127.0.0.1', CLIENT_URL: 'http://127.0.0.1', TRUST_PROXY: '1', GEOIP_DISABLE: '1',
  });
  const { Client } = require('pg');
  const db = require('../config/database');
  const User = require('../models/User');
  const Request = require('../models/Request');
  const Offer = require('../models/Offer');
  const Message = require('../models/Message');
  const Conversation = require('../models/Conversation');
  const UserVerification = require('../models/UserVerification');
  const install = require('../services/installService');
  const jwt = require('../utils/jwt');
  const { hashPassword } = require('../utils/hash');
  const policy = require('../middleware/verificationPolicy');
  const registerChatHandlers = require('../socket/chatHandler');
  let server, base, createdDatabase = false, client, provider, admin, hash;
  const maintenance = () => new Client({ host: '127.0.0.1', port, user: 'postgres', password: '', database: 'postgres', ssl: false });
  const identity = () => `localpolicy_${crypto.randomBytes(8).toString('hex')}`;
  const job = user => ({ client_id: user.id, title: 'Local policy request', description: 'Disposable local policy security fixture' });
  const denied = promise => assert.rejects(promise, err => err.status === 403 && err.message === 'verification_required');
  async function account(role) {
    const id = await User.create({ full_name: 'Local Verification Fixture', username: identity(), email: `${identity()}@example.invalid`,
      phone: `05${String(crypto.randomInt(100000000)).padStart(8, '0')}`, password_hash: hash, role });
    const user = await User.findByIdRaw(id);
    return { ...user, token: jwt.sign({ id, role, auth_version: 0 }) };
  }
  async function setPolicy({ block = true, providerMethods = 'sms', clientMethods = '', guests = true } = {}) {
    const values = { verify_block_until_verified: String(block), verify_required_for_provider: providerMethods,
      verify_required_for_client: clientMethods, verify_allow_guest_browsing: String(guests) };
    for (const [key, value] of Object.entries(values)) await db.query('UPDATE settings SET setting_value = ? WHERE setting_key = ?', [value, key]);
  }
  async function verify(user, method, options = {}) {
    const identifier = options.identifier ?? (method === 'email' ? user.email : user.phone);
    return UserVerification.upsert({ user_id: user.id, method, status: options.status || 'verified', identifier,
      expires_at: options.expires_at || null, metadata: options.metadata || { confirmed_via: 'otp' } });
  }
  async function api(path, { user, body, method = 'GET', expected = 200 } = {}) {
    const response = await fetch(base + path, { method, headers: { 'Accept-Language': 'en', ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const result = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${result.message}`);
    return result;
  }
  const count = async table => Number((await db.query(`SELECT COUNT(*) AS total FROM ${table}`))[0].total);
  test.before(async () => {
    const conn = maintenance(); await conn.connect();
    try { await conn.query(`CREATE DATABASE "${databaseName}"`); createdDatabase = true; } finally { await conn.end(); }
    const setup = await install.setupFromEnv();
    assert.equal(setup.migrations.flatMap(item => item.errors).length, 0);
    hash = await hashPassword('Disposable-Local-Verification-2026');
    client = await account('client'); provider = await account('provider'); admin = await account('admin');
    server = require('../app').listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  test.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.getPool().end();
    if (createdDatabase) {
      const conn = maintenance(); await conn.connect();
      try { await conn.query(`DROP DATABASE "${databaseName}"`); } finally { await conn.end(); }
    }
  });
  test.beforeEach(async () => {
    await setPolicy();
    await db.query('DELETE FROM user_verifications WHERE user_id IN (?, ?)', [client.id, provider.id]);
    await db.query('UPDATE users SET is_verified = 0 WHERE id IN (?, ?)', [client.id, provider.id]);
  });

  test('disabled blocking, empty role requirements and administrator exemption preserve normal access', async () => {
    await setPolicy({ block: false, providerMethods: 'sms,email', clientMethods: 'nafath' });
    await policy.assertMarketplaceWriteAccess(client.id); await policy.assertMarketplaceWriteAccess(provider.id);
    await setPolicy({ providerMethods: 'sms', clientMethods: '' });
    await policy.assertMarketplaceWriteAccess(client.id); await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await policy.assertMarketplaceWriteAccess(admin.id);
    await setPolicy({ providerMethods: '', clientMethods: '' });
    await policy.assertMarketplaceWriteAccess(provider.id);
  });

  test('all configured methods require verified records bound to current contact, regardless of broad verified flag', async () => {
    await setPolicy({ providerMethods: 'sms,email' });
    await db.query('UPDATE users SET is_verified = 1 WHERE id = ?', [provider.id]);
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await denied(policy.assertMarketplaceWriteAccess({ id: provider.id, role: 'admin', is_verified: 1 }));
    await verify(provider, 'sms'); await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'email', { identifier: 'different@example.invalid' }); await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'email', { identifier: ` ${provider.email.toUpperCase()} ` });
    await verify(provider, 'sms', { identifier: `${provider.phone.slice(0, 3)} ${provider.phone.slice(3)}` });
    await policy.assertMarketplaceWriteAccess(provider.id);
    await verify(provider, 'sms', { identifier: '0500000000' }); await denied(policy.assertMarketplaceWriteAccess(provider.id));
  });

  test('pending, expired and unapproved contact records cannot satisfy requirements', async () => {
    await setPolicy({ providerMethods: 'whatsapp,email' });
    await verify(provider, 'whatsapp'); await verify(provider, 'email', { status: 'pending' });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'email', { expires_at: new Date(Date.now() - 1000).toISOString() });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'email'); await db.query("UPDATE user_verifications SET verified_at = NULL WHERE user_id = ? AND method = 'email'", [provider.id]);
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'email'); await policy.assertMarketplaceWriteAccess(provider.id);
  });

  test('request HTTP and direct model writes enforce client requirements while account recovery remains available', async () => {
    await setPolicy({ clientMethods: 'email' });
    const before = await count('requests');
    await denied(Request.create(job(client)));
    const result = await api('/requests', { user: client, method: 'POST', body: job(client), expected: 403 });
    assert.match(result.message, /verification/i);
    assert.notEqual(result.message, 'verification_required');
    assert.equal(await count('requests'), before);
    await api('/auth/me', { user: client }); await api('/verify/status', { user: client }); await api('/requests/my', { user: client });
    await verify(client, 'email');
    await api('/requests', { user: client, method: 'POST', body: job(client), expected: 201 });
  });

  test('offer model and HTTP reject unverified providers and old bids cannot bypass provider verification at acceptance', async () => {
    const id = await Request.create(job(client));
    const before = await count('offers');
    await denied(Offer.create({ request_id: id, provider_id: provider.id, price: 25 }));
    await api('/offers', { user: provider, method: 'POST', body: { request_id: id, price: 25 }, expected: 403 });
    assert.equal(await count('offers'), before);
    await setPolicy({ block: false });
    const bid = await Offer.create({ request_id: id, provider_id: provider.id, price: 25 });
    await setPolicy();
    await denied(Offer.acceptOffer(bid, client.id));
    await api(`/offers/${bid}/accept`, { user: client, method: 'PUT', body: {}, expected: 403 });
    assert.equal((await Request.findById(id)).status, 'open');
    assert.equal((await Offer.findById(bid)).status, 'pending');
    await verify(provider, 'sms');
    await setPolicy({ clientMethods: 'email' });
    await denied(Offer.acceptOffer(bid, client.id));
    await verify(client, 'email');
    await api(`/offers/${bid}/accept`, { user: client, method: 'PUT', body: {}, expected: 200 });
    assert.equal((await Request.findById(id)).assigned_provider_id, provider.id);
  });

  test('chat HTTP and direct message writes are blocked but established reads, deletion and stop remain accessible', async () => {
    await setPolicy({ block: false });
    const conversation = await Conversation.findOrCreateBetween(client.id, provider.id);
    const message = await Message.create({ conversation_id: conversation, sender_id: client.id, content: 'Existing local recovery message' });
    const id = await Request.create(job(client));
    await setPolicy({ clientMethods: 'email' });
    const before = await count('messages');
    await denied(Message.create({ conversation_id: conversation, sender_id: client.id, content: 'Policy blocked' }));
    await api(`/chat/conversations/${conversation}/messages`, { user: client, method: 'POST', body: { content: 'Policy blocked' }, expected: 403 });
    await api('/chat/conversations', { user: client, method: 'POST', body: { user_id: provider.id }, expected: 403 });
    await api(`/requests/${id}/chat`, { user: client, method: 'POST', body: {}, expected: 403 });
    await api(`/chat/conversations/${conversation}/location`, { user: client, method: 'POST', body: { latitude: 26.3, longitude: 43.9 }, expected: 403 });
    assert.equal(await count('messages'), before);
    await api(`/chat/conversations/${conversation}/messages`, { user: client });
    await api(`/chat/conversations/${conversation}/read`, { user: client, method: 'PUT', body: {} });
    await api(`/chat/conversations/${conversation}/messages/${message}`, { user: client, method: 'DELETE' });
    await api(`/chat/conversations/${conversation}/location`, { user: client, method: 'DELETE' });
    await api(`/requests/${id}/status`, { user: client, method: 'PUT', body: { status: 'cancelled' } });
    await api(`/requests/${id}`, { user: client, method: 'DELETE' });
    await verify(client, 'email');
    await api(`/chat/conversations/${conversation}/messages`, { user: client, method: 'POST', body: { content: 'Verified local message' }, expected: 201 });
  });

  test('Socket.IO chat and live location handlers cannot bypass policy and preserve recovery acknowledgements', async () => {
    const conversation = await Conversation.findOrCreateBetween(client.id, provider.id);
    await setPolicy({ clientMethods: 'email' });
    const handlers = new Map();
    const socket = { id: 'local-policy-socket', user: client, on: (name, handler) => handlers.set(name, handler), join() {}, leave() {} };
    const io = { in() { return { async fetchSockets() { return []; } }; } };
    registerChatHandlers(io, socket);
    const invoke = async (name, data) => { let result; await handlers.get(name)(data, ack => { result = ack; }); return result; };
    const messages = await count('messages'), points = await count('location_shares');
    assert.equal((await invoke('chat:send', { conversationId: conversation, content: 'Blocked socket write' })).ok, false);
    assert.equal((await invoke('location:share', { conversationId: conversation, latitude: 26.3, longitude: 43.9 })).ok, false);
    assert.equal(await count('messages'), messages); assert.equal(await count('location_shares'), points);
    assert.equal((await invoke('chat:join', conversation)).ok, true);
    assert.equal((await invoke('chat:read', { conversationId: conversation })).ok, true);
    assert.equal((await invoke('location:stop', { conversationId: conversation })).ok, true);
    await verify(client, 'email');
    assert.equal((await invoke('chat:send', { conversationId: conversation, content: 'Verified local socket write' })).ok, true);
    assert.equal((await invoke('location:share', { conversationId: conversation, latitude: 26.3, longitude: 43.9 })).ok, true);
    assert.equal(await count('messages'), messages + 1); assert.equal(await count('location_shares'), points + 1);
  });

  test('disabled guest browsing gates requests, provider profiles and public reviews while essential public endpoints stay available', async () => {
    const id = await Request.create(job(client));
    await setPolicy({ guests: false });
    for (const path of ['/requests/nearby', `/requests/${id}`, `/users/${provider.id}`, `/users/${provider.id}/reviews`,
      `/reviews/user/${provider.id}`, `/reviews/user/${provider.id}/stats`, `/reviews/provider/${provider.id}`, '/reviews/1/translation']) {
      await api(path, { expected: 401 });
    }
    for (const path of ['/requests/nearby', `/requests/${id}`, `/users/${provider.id}`, `/reviews/user/${provider.id}`]) await api(path, { user: client });
    for (const path of ['/verify/policy', '/settings/public', '/categories', '/services', '/countries', '/cities', '/health', '/health/db']) await api(path);
    await api('/auth/me', { user: client }); await api('/verify/status', { user: client });
    await setPolicy({ guests: true }); await api('/requests/nearby');
  });

  test('Nafath requires bound real approval proof and retains valid legacy approvals past pending timeout', async () => {
    await setPolicy({ providerMethods: 'nafath' });
    const proof = { transactionId: identity(), integrationId: 1, provider: 'nafath', confirmed_via: 'nafath' };
    const identifier = '1234567890';
    await verify(provider, 'nafath', { identifier, metadata: { ...proof, provider: 'noop' } });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'nafath', { identifier, metadata: { confirmed_via: 'nafath' } });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'nafath', { identifier: 'invalid-national-id', metadata: proof });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    await verify(provider, 'nafath', { status: 'pending', identifier, expires_at: new Date(Date.now() + 60000).toISOString(), metadata: proof });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    assert.equal(await UserVerification.approveNafath(provider.id, proof.transactionId, proof.integrationId, proof.provider, { confirmed_via: 'nafath' }), true);
    assert.equal((await UserVerification.findCurrent(provider.id, 'nafath')).expires_at, null);
    await policy.assertMarketplaceWriteAccess(provider.id);
    await db.query("UPDATE user_verifications SET expires_at = ? WHERE user_id = ? AND method = 'nafath'", [new Date(Date.now() - 60000).toISOString(), provider.id]);
    await policy.assertMarketplaceWriteAccess(provider.id);
  });

  test('contact replacement immediately invalidates verification-dependent marketplace access', async () => {
    const user = await account('client');
    await setPolicy({ clientMethods: 'sms,email' }); await verify(user, 'sms'); await verify(user, 'email');
    await Request.create(job(user));
    // Email is deliberately not editable through the self-profile model.
    // An ignored mass-assignment field must not invalidate an unchanged email.
    await User.update(user.id, { full_name: 'Local Renamed Account', email: `${identity()}@example.invalid` });
    assert.equal((await User.findByIdRaw(user.id)).email, user.email);
    assert.ok(await UserVerification.findCurrent(user.id, 'email'));
    await policy.assertMarketplaceWriteAccess(user.id);
    await User.update(user.id, { phone: `06${String(crypto.randomInt(100000000)).padStart(8, '0')}` });
    await denied(Request.create(job(user)));
    assert.equal(await UserVerification.findCurrent(user.id, 'sms'), null);
  });

  test('unknown required methods and policy database failures fail closed', async () => {
    await setPolicy({ providerMethods: 'unsupported' });
    await denied(policy.assertMarketplaceWriteAccess(provider.id));
    const databaseError = new Error('Disposable local unavailable policy store');
    await assert.rejects(policy.assertMarketplaceWriteAccess(provider.id, { query: async (sql, args) => {
      if (sql.includes('FROM settings')) throw databaseError;
      return db.query(sql, args);
    } }), err => err === databaseError);
  });
  test('AYK-519/526: the verification code has 4 digits unless the administration sets 5 to 8; anything else means 4', async () => {
    const verification = require('../services/verificationService');
    const expected = { '4': 4, '5': 5, '6': 6, '8': 8, '3': 4, '9': 4, '10': 4, 'abc': 4, '': 4 };
    try {
      for (const [stored, want] of Object.entries(expected)) {
        await db.query("UPDATE settings SET setting_value = ? WHERE setting_key = 'verify_otp_length'", [stored]);
        assert.equal((await verification.getPolicy()).otp_length, want, `saved value «${stored}»`);
      }
    } finally { await db.query("UPDATE settings SET setting_value = '4' WHERE setting_key = 'verify_otp_length'"); }
    for (const n of [4, 5, 6, 8]) for (let i = 0; i < 100; i += 1) assert.match(verification.generateOtp(n), new RegExp(`^\\d{${n}}$`));
    assert.throws(() => verification.generateOtp(3), /Invalid OTP length/);
    assert.throws(() => verification.generateOtp(9), /Invalid OTP length/);
  });

  test('AYK-521: the verification SMS uses the text the administration edited, and ignores an edit that lost the code', async () => {
    const { otpSmsText } = require('../utils/otpMessage');
    await db.query("DELETE FROM ui_text_overrides WHERE text_key = 'auth.sms_otp'");
    assert.equal(await otpSmsText('4821', 'en'), 'Your verification code is: 4821\nDo not share this code with anyone\ntrbhh.sa');
    await db.query("INSERT INTO ui_text_overrides (lang, text_key, text_value) VALUES ('en', 'auth.sms_otp', 'Code {{code}} - keep it private')");
    assert.equal(await otpSmsText('4821', 'en'), 'Code 4821 - keep it private');
    assert.equal(await otpSmsText('4821', 'ar'), 'رمز التحقق الخاص بك هو: 4821\nلا تشارك الرمز مع شخص آخر\ntrbhh.sa', 'another language is untouched');
    await db.query("UPDATE ui_text_overrides SET text_value = 'Code without the number' WHERE lang = 'en' AND text_key = 'auth.sms_otp'");
    assert.match(await otpSmsText('4821', 'en'), /4821/, 'an edit without {{code}} is ignored');
    await db.query("DELETE FROM ui_text_overrides WHERE text_key = 'auth.sms_otp'");
  });

  test('AYK-527: the SMS account of the panel: super administrator only, key encrypted and never returned, test through a fake transport', async () => {
    const smsAccount = require('../services/smsAccount');
    const integrations = require('../services/integrations');
    const plain = await account('admin');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [admin.id]);
    // 403 for everyone but the super administrator
    for (const user of [undefined, client, provider]) await api('/admin/sms-account', { user, expected: user ? 403 : 401 });
    await api('/admin/sms-account', { user: plain, expected: 403 });
    await api('/admin/sms-account', { user: plain, method: 'PUT', body: { provider: 'taqnyat', api_key: 'x' }, expected: 403 });
    assert.equal((await api('/admin/sms-account', { user: admin })).data.configured, false);
    // an unsafe address is refused
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'custom', api_url: 'https://127.0.0.1/send', api_key: 'SECRETKEY-9876' }, expected: 400 });
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'custom', api_url: 'http://sms.example.com/send', api_key: 'SECRETKEY-9876' }, expected: 400 });
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'taqnyat', sender: 'AnyService' }, expected: 400 }); // no key at all
    // save: the key is in the database only encrypted, and not in the answer, the status or the log
    const saved = await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'taqnyat', sender: 'AnyService', api_key: 'SECRETKEY-9876' } });
    assert.doesNotMatch(JSON.stringify(saved), /SECRETKEY/);
    assert.equal(saved.data.key_last4, '9876');
    const stored = await db.queryOne('SELECT * FROM sms_account WHERE id = 1');
    assert.doesNotMatch(JSON.stringify(stored), /SECRETKEY/);
    assert.equal(require('../utils/encryption').decrypt(stored.api_key_encrypted), 'SECRETKEY-9876');
    const logs = JSON.stringify(await db.query("SELECT * FROM activity_logs WHERE action LIKE 'admin.sms.%'"));
    assert.doesNotMatch(logs, /SECRETKEY/);
    assert.match(logs, /admin\.sms\.save/);
    assert.match(logs, /api\.taqnyat\.sa/);
    // changing the provider with the key left empty keeps the key
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'msegat', sender: 'AnyService', username: 'acct' } });
    assert.equal(require('../utils/encryption').decrypt((await db.queryOne('SELECT api_key_encrypted FROM sms_account WHERE id = 1')).api_key_encrypted), 'SECRETKEY-9876');
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'taqnyat', sender: 'AnyService' } });
    // every site SMS goes through the panel account now; the test goes out with the saved set-up, through a fake transport
    const seen = [];
    smsAccount._setTransport(async request => { seen.push(request); return { status: 201, text: JSON.stringify({ statusCode: 201 }) }; });
    try {
      const { adapter } = await integrations.resolveActive('sms');
      assert.equal(adapter, smsAccount.panelAdapter);
      await adapter.send({ to: '+966512345678', message: 'code 4821' });
      assert.equal(seen[0].headers.Authorization, 'Bearer SECRETKEY-9876');
      assert.deepEqual(JSON.parse(seen[0].body), { recipients: ['966512345678'], body: 'code 4821', sender: 'AnyService' });
      await api('/admin/sms-account/test', { user: admin, method: 'POST', body: { to: '0512345678' } });
      assert.equal(seen.length, 2);
      // an answer without the success mark is a failure
      smsAccount._setTransport(async () => ({ status: 200, text: JSON.stringify({ statusCode: 400 }) }));
      await api('/admin/sms-account/test', { user: admin, method: 'POST', body: { to: '0512345678' }, expected: 502 });
      smsAccount._setTransport(async () => ({ status: 500, text: '{}' }));
      await api('/admin/sms-account/test', { user: admin, method: 'POST', body: { to: '0512345678' }, expected: 502 });
      // five tests an hour (three used so far, failed ones count)
      smsAccount._setTransport(async () => ({ status: 201, text: '{"statusCode":201}' }));
      for (let i = 0; i < 2; i += 1) await api('/admin/sms-account/test', { user: admin, method: 'POST', body: { to: '0512345678' } });
      await api('/admin/sms-account/test', { user: admin, method: 'POST', body: { to: '0512345678' }, expected: 429 });
    } finally { smsAccount._setTransport(null); }
    // back to the server set-up: the row goes, the activity is logged
    await api('/admin/sms-account', { user: admin, method: 'DELETE' });
    assert.equal((await api('/admin/sms-account', { user: admin })).data.configured, false);
    assert.notEqual((await integrations.resolveActive('sms')).adapter, smsAccount.panelAdapter);
    assert.match(JSON.stringify(await db.query("SELECT action FROM activity_logs WHERE action = 'admin.sms.remove'")), /admin\.sms\.remove/);
  });

  test('AYK-528: the link to the SMS provider is watched: two failures open an outage, administrators are told, the first success closes it with its length', async () => {
    const health = require('../services/smsHealth');
    const plain = await account('admin');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [admin.id]);
    await db.query('DELETE FROM sms_outages'); await db.query("UPDATE sms_health_state SET status = 'unknown', fail_streak = 0, last_check_at = NULL WHERE id = 1");
    const noted = async (user, type) => Number((await db.queryOne('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = ?', [user.id, type])).n);
    const t0 = new Date('2026-12-01T10:00:00Z');
    await health.record({ ok: true, provider: 'taqnyat', now: t0 });
    assert.equal((await health.report()).status, 'up');
    await health.record({ ok: false, provider: 'taqnyat', error: 'timeout', now: new Date(t0.getTime() + 300000) });
    assert.equal((await health.report()).outage_count, 0, 'one failure is not an outage');
    await health.record({ ok: false, provider: 'taqnyat', error: 'timeout', now: new Date(t0.getTime() + 600000) });
    let report = await health.report(); assert.equal(report.status, 'down'); assert.equal(report.outage_count, 1); assert.equal(report.outages[0].ongoing, true);
    assert.equal(await noted(admin, 'sms_outage'), 1);
    assert.equal(await noted(plain, 'sms_outage'), 0, 'an administrator without the integrations permission is not told');
    await health.record({ ok: false, provider: 'taqnyat', error: 'timeout', now: new Date(t0.getTime() + 900000) });
    assert.equal((await health.report()).outage_count, 1, 'a longer outage is still one row');
    assert.equal(await noted(admin, 'sms_outage'), 1, 'and one notice');
    // the first success closes it, with the length: it began with the first failure of the streak (10 minutes before the confirming one)
    await health.record({ ok: true, provider: 'taqnyat', now: new Date(t0.getTime() + 1800000) });
    report = await health.report(); assert.equal(report.status, 'up'); assert.equal(report.outages[0].ongoing, false);
    assert.equal(report.outages[0].duration_seconds, 1500, 'from 10:05 to 10:30');
    assert.equal(await noted(admin, 'sms_recovered'), 1);
    assert.match((await db.queryOne("SELECT body FROM notifications WHERE user_id = ? AND type = 'sms_recovered'", [admin.id])).body, /25 دقيقة/);
    assert.ok(report.availability_percent < 100 && report.availability_percent > 99);
    // the five-minute check: one copy at a time, and a probe that fails counts
    await db.query("UPDATE sms_health_state SET last_check_at = NULL WHERE id = 1");
    const now = new Date('2026-12-02T10:00:00Z');
    assert.equal((await health.check({ now, probeFn: async () => ({ ok: false, provider: 'taqnyat', error: 'refused' }) })).ok, false);
    assert.equal((await health.check({ now: new Date(now.getTime() + 1000), probeFn: async () => assert.fail('a second copy must not probe') })).skipped, true);
    assert.equal((await db.queryOne('SELECT fail_streak FROM sms_health_state WHERE id = 1')).fail_streak, 1);
    // the page: administrators with the permission only
    await api('/admin/integrations/sms-health', { user: client, expected: 403 });
    await api('/admin/integrations/sms-health', { user: plain, expected: 403 });
    const shown = (await api('/admin/integrations/sms-health', { user: admin })).data;
    assert.ok(Array.isArray(shown.outages)); assert.equal(shown.outages[0].duration_seconds, 1500);
    assert.equal((await api('/admin/integrations/sms-health/check', { user: admin, method: 'POST' })).data.result.skipped, true, 'no provider set: nothing to probe');
  });

  test('AYK-530: messages from the administration to providers: one by phone, a profession, everyone; replies on or off; who received, read and rated', async () => {
    const contentTranslation = require('../services/contentTranslation');
    const plain = await account('admin');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [admin.id]);
    const category = (await db.queryOne("INSERT INTO categories (name_ar, name_en, slug) VALUES ('سباكة اختبار', 'Test plumbing', 'bc-plumbing') RETURNING id")).id;
    const other = (await db.queryOne("INSERT INTO categories (name_ar, name_en, slug) VALUES ('كهرباء اختبار', 'Test electric', 'bc-electric') RETURNING id")).id;
    const makeProvider = async (lang, categoryId, phone) => {
      const user = await account('provider');
      await db.query('UPDATE users SET ui_lang = ?, phone = ? WHERE id = ?', [lang, phone, user.id]);
      await db.query('INSERT INTO provider_profiles (user_id, category_id) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET category_id = EXCLUDED.category_id', [user.id, categoryId]);
      return user;
    };
    const p1 = await makeProvider('en', category, '0555000111'), p2 = await makeProvider('ur', category, '0555000222'), p3 = await makeProvider('ar', other, '0555000333');
    // only the administration with the users permission
    for (const user of [undefined, client, provider]) await api('/admin/broadcasts', { user, expected: user ? 403 : 401 });
    await api('/admin/broadcasts', { user: plain, expected: 403 });
    // find by phone, any form
    for (const q of ['0555000111', '+966555000111', '555000111']) assert.deepEqual((await api('/admin/broadcasts/providers?q=' + encodeURIComponent(q), { user: admin })).data.map(r => r.id), [p1.id], q);
    // preview counts
    assert.equal((await api('/admin/broadcasts/preview', { user: admin, method: 'POST', body: { audience: 'category', category_id: category } })).data.count, 2);
    assert.equal((await api('/admin/broadcasts/preview', { user: admin, method: 'POST', body: { audience: 'users', user_ids: [p3.id, client.id] } })).data.count, 1, 'only providers');
    // validation
    await api('/admin/broadcasts', { user: admin, method: 'POST', body: { audience: 'all', title: '', body: 'x' }, expected: 400 });
    await api('/admin/broadcasts', { user: admin, method: 'POST', body: { audience: 'category', category_id: 999999, title: 't', body: 'x' }, expected: 400 });
    // region (a provider's city's region), alone and with a profession
    const region = (await db.queryOne("INSERT INTO regions (name_ar, name_en) VALUES ('منطقة اختبار', 'Test region') RETURNING id")).id;
    const city = (await db.queryOne("INSERT INTO cities (name_ar, name_en, region_id) VALUES ('مدينة اختبار', 'Test city', ?) RETURNING id", [region])).id;
    await db.query('UPDATE users SET city_id = ? WHERE id = ?', [city, p1.id]);
    const countFor = async body => (await api('/admin/broadcasts/preview', { user: admin, method: 'POST', body })).data.count;
    assert.equal(await countFor({ audience: 'filter', region_id: region }), 1, 'a region alone');
    assert.equal(await countFor({ audience: 'filter', region_id: region, category_id: category }), 1, 'region and profession together');
    assert.equal(await countFor({ audience: 'filter', region_id: region, category_id: other }), 0, 'the profession must match too');
    assert.equal(await countFor({ audience: 'filter', category_id: category }), 2, 'a profession alone');
    assert.equal(await countFor({ audience: 'filter' }), 0, 'neither: nobody');
    // one provider, replies OFF
    const one = (await api('/admin/broadcasts', { user: admin, method: 'POST', expected: 201, body: { audience: 'users', user_ids: [p1.id], title: 'تنبيه مهم', body: 'يرجى تحديث بياناتك', replies_allowed: false } })).data;
    assert.equal(one.recipients, 1);
    const ticket1 = await db.queryOne("SELECT t.id FROM support_tickets t WHERE t.broadcast_id = ? AND t.user_id = ?", [one.id, p1.id]);
    const note = await db.queryOne("SELECT title, link FROM notifications WHERE user_id = ? AND type = 'admin_message'", [p1.id]);
    assert.equal(note.link, '/support/' + ticket1.id);
    // the recipient reads it (marks it read), cannot reply, can rate 1..5 only
    const seen = (await api('/support/' + ticket1.id, { user: p1 })).data;
    assert.equal(seen.broadcast.replies_allowed, false);
    assert.equal(seen.messages[0].body, 'يرجى تحديث بياناتك');
    await api('/support/' + ticket1.id + '/messages', { user: p1, method: 'POST', body: { body: 'شكرا' }, expected: 403 });
    await api('/support/' + ticket1.id + '/rating', { user: p1, method: 'POST', body: { rating: 6 }, expected: 400 });
    await api('/support/' + ticket1.id + '/rating', { user: p1, method: 'POST', body: { rating: 4 } });
    await api('/support/' + ticket1.id + '/rating', { user: p2, method: 'POST', body: { rating: 5 }, expected: 404 });
    // a profession, replies ON: both in the profession, none outside it
    const group = (await api('/admin/broadcasts', { user: admin, method: 'POST', expected: 201, body: { audience: 'category', category_id: category, title: 'عرض', body: 'نص الرسالة', replies_allowed: true } })).data;
    assert.equal(group.recipients, 2);
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS n FROM support_tickets WHERE broadcast_id = ? AND user_id = ?', [group.id, p3.id])).n), 0);
    const ticket2 = await db.queryOne('SELECT id FROM support_tickets WHERE broadcast_id = ? AND user_id = ?', [group.id, p2.id]);
    await api('/support/' + ticket2.id + '/messages', { user: p2, method: 'POST', body: { body: 'تم' }, expected: 201 });
    // the recipient's language is kept for each (the notice and the thread are read in it)
    assert.equal((await db.queryOne('SELECT lang FROM admin_broadcast_recipients WHERE broadcast_id = ? AND user_id = ?', [group.id, p2.id])).lang, 'ur');
    // everyone
    const everyone = (await api('/admin/broadcasts', { user: admin, method: 'POST', expected: 201, body: { audience: 'all', title: 'للجميع', body: 'رسالة عامة' } })).data;
    assert.ok(everyone.recipients >= 3);
    // the report: who received, read, rated, replied
    const report = (await api('/admin/broadcasts/' + one.id, { user: admin })).data;
    assert.equal(report.recipients_count, 1); assert.equal(Number(report.read_count), 1); assert.equal(Number(report.rating_avg), 4);
    assert.equal(report.recipients[0].user_id, p1.id); assert.ok(report.recipients[0].read_at); assert.equal(report.recipients[0].rating, 4);
    const groupReport = (await api('/admin/broadcasts/' + group.id, { user: admin })).data;
    assert.equal(Number(groupReport.replies_count), 1); assert.equal(groupReport.recipients.length, 2);
    assert.ok((await api('/admin/broadcasts', { user: admin })).data.length >= 3);
    assert.match(JSON.stringify(await db.query("SELECT action FROM activity_logs WHERE action = 'admin.broadcast.send'")), /admin\.broadcast\.send/);
    assert.ok(contentTranslation.LANGS.includes('ur'));
  });

  test('AYK-540: the sender name can be changed alone, and a test message (phone, text, sender) goes through whatever sends now', async () => {
    const smsAccount = require('../services/smsAccount');
    const ApiIntegration = require('../models/ApiIntegration');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [admin.id]);
    await db.query('DELETE FROM sms_account'); smsAccount.forget();
    await db.query("DELETE FROM api_integrations WHERE type = 'sms'");
    await db.query("DELETE FROM activity_logs WHERE action = 'admin.sms.test'"); // the earlier tests used this administrator's five an hour
    const plain = await account('admin');
    await api('/admin/sms-account/sender', { user: plain, method: 'PUT', body: { sender: 'aykdmh.sa' }, expected: 403 });
    await api('/admin/sms-account/test-send', { user: plain, method: 'POST', body: { to: '0512345678', message: 'x' }, expected: 403 });
    // nothing sends yet
    await api('/admin/sms-account/test-send', { user: admin, method: 'POST', body: { to: '0512345678', message: 'x' }, expected: 409 });
    // an active integration: only the sender changes, the rest (the key) stays
    const unifonic = require('../services/integrations').getAdapter('sms', 'unifonic');
    const realSend = unifonic.send; const calls = [];
    unifonic.send = async input => { calls.push(input); return {}; }; // no real provider is called
    test.after?.(() => { unifonic.send = realSend; });
    const created = await ApiIntegration.create({ type: 'sms', provider: 'unifonic', label: 'sender test', is_enabled: 1, is_primary: 1, credentials: { app_sid: 'APPSID-1111', sender_name: 'old-name' } });
    await api('/admin/sms-account/sender', { user: admin, method: 'PUT', body: { sender: '' }, expected: 400 });
    const changed = (await api('/admin/sms-account/sender', { user: admin, method: 'PUT', body: { sender: 'aykdmh.sa' } })).data;
    assert.equal(changed.where, 'integration'); assert.equal(changed.sender, 'aykdmh.sa');
    assert.equal((await ApiIntegration.findById(created.id, { includeSecrets: true })).credentials.sender_name, 'aykdmh.sa');
    // the test message: phone, text, optional other sender; bad phone and empty text are refused
    await api('/admin/sms-account/test-send', { user: admin, method: 'POST', body: { to: 'abc', message: 'x' }, expected: 400 });
    await api('/admin/sms-account/test-send', { user: admin, method: 'POST', body: { to: '0512345678', message: '  ' }, expected: 400 });
    const sent = (await api('/admin/sms-account/test-send', { user: admin, method: 'POST', body: { to: '0512345678', message: 'رسالة تجربة', sender: 'other-name' } })).data;
    assert.equal(sent.provider, 'unifonic'); assert.equal(sent.sender, 'other-name');
    assert.equal(calls.length, 1); assert.equal(calls[0].credentials.sender_name, 'other-name'); assert.equal(calls[0].credentials.app_sid, 'APPSID-1111'); assert.equal(calls[0].message, 'رسالة تجربة');
    assert.equal((await ApiIntegration.findById(created.id, { includeSecrets: true })).credentials.sender_name, 'aykdmh.sa', 'a test sender is never saved');
    assert.equal((await ApiIntegration.findById(created.id, { includeSecrets: true })).credentials.app_sid, 'APPSID-1111', 'the key stays');
    unifonic.send = realSend;
    // a panel account: the sender goes into its set-up, and the test uses the override, through a fake transport
    await db.query("DELETE FROM api_integrations WHERE type = 'sms'");
    await api('/admin/sms-account', { user: admin, method: 'PUT', body: { provider: 'taqnyat', sender: 'first', api_key: 'PANELKEY-1111' } });
    const seen = [];
    smsAccount._setTransport(async request => { seen.push(JSON.parse(request.body)); return { status: 201, text: '{"statusCode":201}' }; });
    try {
      await api('/admin/sms-account/test-send', { user: admin, method: 'POST', body: { to: '+966512345678', message: 'نص التجربة', sender: 'aykdmh.sa' } });
      assert.deepEqual(seen[0], { recipients: ['966512345678'], body: 'نص التجربة', sender: 'aykdmh.sa' });
      assert.equal((await api('/admin/sms-account/sender', { user: admin, method: 'PUT', body: { sender: 'aykdmh.sa' } })).data.where, 'panel');
      assert.equal((await api('/admin/sms-account', { user: admin })).data.config.sender, 'aykdmh.sa');
      assert.equal(require('../utils/encryption').decrypt((await db.queryOne('SELECT api_key_encrypted FROM sms_account WHERE id = 1')).api_key_encrypted), 'PANELKEY-1111', 'the key is untouched');
      // a provider that refuses: its reason is shown, nothing hidden
      smsAccount._setTransport(async () => ({ status: 200, text: '{"statusCode":400,"message":"sender not approved"}' }));
      const refused = await fetch(`${base}/admin/sms-account/test-send`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: JSON.stringify({ to: '0512345678', message: 'x' }) });
      assert.equal(refused.status, 502);
    } finally { smsAccount._setTransport(null); await db.query('DELETE FROM sms_account'); smsAccount.forget(); }
    const logs = JSON.stringify(await db.query("SELECT description FROM activity_logs WHERE action IN ('admin.sms.sender','admin.sms.test')"));
    assert.doesNotMatch(logs, /PANELKEY|رسالة تجربة|نص التجربة/);
  });


  test('AYK-545: the administration\'s inbox: source, sender, content, date, who answered; what needs attention comes first', async () => {
    const other = await account('admin');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id IN (?, ?)', [admin.id, other.id]);
    await db.query("UPDATE users SET full_name = 'مدير الأول' WHERE id = ?", [admin.id]);
    await db.query("UPDATE users SET full_name = 'مدير الثاني' WHERE id = ?", [other.id]);
    const writer = await account('client');
    await db.query("UPDATE users SET full_name = 'صاحب الرسالة' WHERE id = ?", [writer.id]);
    await db.query("DELETE FROM notifications WHERE user_id IN (?, ?)", [admin.id, other.id]);
    const first = (await api('/support', { user: writer, method: 'POST', body: { topic: 'support', body: 'الرسالة الأولى لا أستطيع الدخول' }, expected: 201 })).data;
    const second = (await api('/support', { user: writer, method: 'POST', body: { topic: 'support', body: 'الرسالة الثانية سؤال عن الاشتراك' }, expected: 201 })).data;
    // an older unread notice from the system, and a newer one already read
    await db.query("INSERT INTO notifications (user_id, type, title, body, link, is_read, created_at) VALUES (?, 'system', 'قديم غير مقروء', 'تنبيه', '/admin/integrations', 0, CURRENT_TIMESTAMP - INTERVAL '3 days'), (?, 'system', 'جديد مقروء', 'تنبيه', '/admin/security', 1, CURRENT_TIMESTAMP + INTERVAL '1 hour')", [admin.id, admin.id]);
    await db.query("INSERT INTO notifications (user_id, type, title, link) VALUES (?, 'request_new', 'site only', '/requests/1')", [admin.id]);

    await api('/notifications/admin-inbox', { user: writer, expected: 403 });
    const all = await api('/notifications/admin-inbox', { user: admin });
    const titles = all.data.map(n => n.title);
    assert.ok(!titles.includes('site only'), 'the site\'s notices are not in the administration inbox');
    assert.equal(all.meta.unread, 3, 'two messages and the old system notice need attention');
    // those that need attention come first, newest first, then the read one
    assert.deepEqual(all.data.map(n => Number(n.needs_attention)), [1, 1, 1, 0]);
    assert.equal(all.data[all.data.length - 1].title, 'جديد مقروء', 'a newer read notice stays below every unread one');
    assert.equal(all.data[2].title, 'قديم غير مقروء');
    const messageNotice = all.data.find(n => n.link === `/admin/support/${second.id}`);
    assert.equal(messageNotice.source, 'رسائل المستخدمين');
    assert.equal(messageNotice.from_name, 'صاحب الرسالة');
    assert.match(messageNotice.body, /الاشتراك/);
    assert.ok(messageNotice.created_at);
    assert.equal(messageNotice.reply_id, null);
    assert.equal(all.data.find(n => n.title === 'قديم غير مقروء').source, 'الربط والتكاملات');

    // opening the first message reads it for this administrator only
    await api(`/admin/support/${first.id}`, { user: admin });
    const afterOpen = await api('/notifications/admin-inbox?filter=unread', { user: admin });
    assert.ok(!afterOpen.data.some(n => n.link === `/admin/support/${first.id}`));
    const others = await api('/notifications/admin-inbox?filter=unread', { user: other });
    assert.ok(others.data.some(n => n.link === `/admin/support/${first.id}`), 'the other administrator still has it');

    // the other administrator answers the second message: handled for everyone, with who and when
    await api(`/admin/support/${second.id}/messages`, { user: other, method: 'POST', body: { body: 'تم تفعيل اشتراكك' }, expected: 201 });
    const answered = await api('/notifications/admin-inbox', { user: admin });
    const row = answered.data.find(n => n.link === `/admin/support/${second.id}`);
    assert.ok(row.reply_id);
    assert.equal(row.replied_by, 'مدير الثاني');
    assert.ok(row.replied_at);
    assert.match(row.reply_body, /تفعيل/);
    assert.equal(Number(row.needs_attention), 0);
    assert.ok(answered.data.indexOf(row) > answered.data.findIndex(n => n.title === 'قديم غير مقروء'), 'answered goes below what still needs attention');
    assert.equal((await api('/notifications/admin-inbox?filter=replied', { user: admin })).data.length, 1);
    assert.ok(!(await api('/notifications/admin-inbox?filter=unread', { user: other })).data.some(n => n.link === `/admin/support/${second.id}`));
    // the bell counts only what still needs attention
    assert.equal((await api('/notifications?scope=admin', { user: admin })).meta.unread, (await api('/notifications/admin-inbox', { user: admin })).meta.unread);
    const page = await api('/notifications/admin-inbox?limit=1&page=2', { user: admin });
    assert.equal(page.data.length, 1);
    assert.equal(page.meta.pagination.page, 2);
  });


  test('AYK-547: «لم أجد المهنة المناسبة لي»: a profession is suggested, waits for the administration, and is approved or refused with the person told in their language', async () => {
    const boss = await account('admin'); const writer = await account('provider'); const second = await account('client');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [boss.id]);
    await db.query("UPDATE users SET full_name = 'صاحب الاقتراح', ui_lang = 'en' WHERE id = ?", [writer.id]);
    await db.query('DELETE FROM notifications WHERE user_id IN (?, ?, ?)', [boss.id, writer.id, second.id]);
    await db.query("DELETE FROM profession_suggestions");
    // too short / too long / markup is cleaned
    await api('/categories/suggestions', { method: 'POST', body: { name: 'x' }, expected: 400 });
    await api('/categories/suggestions', { method: 'POST', body: { name: 'y'.repeat(61) }, expected: 400 });
    // already in the list: told so, with the profession to choose
    const known = await db.queryOne('SELECT id, name_ar FROM categories WHERE deleted_at IS NULL AND is_active = 1 ORDER BY id LIMIT 1');
    const exists = await fetch(`${base}/categories/suggestions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.token}`, 'Accept-Language': 'en' }, body: JSON.stringify({ name: `  ${known.name_ar}  ` }) });
    assert.equal(exists.status, 409);
    assert.equal((await exists.json()).data.category_id, known.id);
    // a signed-in provider suggests; the administration is told
    const sent = await api('/categories/suggestions', { user: writer, method: 'POST', body: { name: '  مُصلّح   ساعات <b>قديمة</b> ' }, expected: 201 });
    assert.match(sent.message, /suggestion reached us/);
    const row = await db.queryOne("SELECT * FROM profession_suggestions WHERE status = 'pending'");
    assert.equal(row.name, 'مُصلّح ساعات قديمة'); // markup removed, spaces collapsed
    assert.ok(!/[<>]/.test(row.name));
    assert.equal(Number(row.user_id), writer.id);
    const told = await api('/notifications/admin-inbox', { user: boss });
    const notice = told.data.find(n => n.type === 'category_suggestion');
    assert.equal(notice.title, 'إضافة مهنة تنتظر الموافقة');
    assert.equal(notice.source, 'المهن المقترحة');
    assert.match(notice.body, /صاحب الاقتراح/);
    assert.equal(Number(notice.needs_attention), 1);
    // the same name again (from someone else): thanked, but the administration is not told twice
    await api('/categories/suggestions', { user: second, method: 'POST', body: { name: row.name }, expected: 201 });
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM profession_suggestions WHERE status = 'pending'")).n), 2, 'both people are kept, to be told the result');
    assert.equal((await api('/notifications/admin-inbox', { user: boss })).data.filter(n => n.type === 'category_suggestion').length, 1);
    // a visitor may suggest too (registering as a provider)
    await api('/categories/suggestions', { method: 'POST', body: { name: 'مدرب سباحة للأطفال' }, expected: 201 });
    // a person has at most five waiting
    for (let i = 0; i < 4; i += 1) await api('/categories/suggestions', { user: writer, method: 'POST', body: { name: `مهنة اختبار ${i}` }, expected: 201 });
    await api('/categories/suggestions', { user: writer, method: 'POST', body: { name: 'مهنة اختبار زائدة' }, expected: 429 });
    // only the administration reads and decides
    await api('/categories/suggestions', { user: writer, expected: 403 });
    await api(`/categories/suggestions/${row.id}/approve`, { user: writer, method: 'POST', body: {}, expected: 403 });
    const list = await api('/categories/suggestions', { user: boss });
    assert.equal(list.meta.pending, 6);
    assert.ok(list.data.some(s => s.name === row.name && Number(s.people) === 2), 'one line for the name, with how many wrote it');
    assert.equal(list.data.filter(s => s.name === row.name).length, 1);
    // approve with the Arabic name the administration writes: the profession exists with its translations, the people are told in their language
    const before = Number((await db.queryOne('SELECT COUNT(*) AS n FROM categories')).n);
    const approved = await api(`/categories/suggestions/${row.id}/approve`, { user: boss, method: 'POST', body: { name_ar: 'إصلاح الساعات' } });
    const category = approved.data.category;
    assert.equal(category.name_ar, 'إصلاح الساعات');
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS n FROM categories')).n), before + 1);
    assert.ok((await api('/categories')).data.some(c => c.id === category.id), 'it shows in the public list');
    const mine = await api('/notifications', { user: writer });
    const answer = mine.data.find(n => n.type === 'profession_approved');
    assert.equal(answer.title, 'Your profession was added', 'in the language of the person (English)');
    assert.equal(answer.body, '“مُصلّح ساعات قديمة” was added to the professions list');
    assert.ok((await api('/notifications', { user: second })).data.some(n => n.type === 'profession_approved'), 'the other person who wrote the same name is told too');
    assert.equal((await db.queryOne("SELECT status FROM profession_suggestions WHERE id = ?", [row.id])).status, 'approved');
    // approving again / a profession that now exists
    await api(`/categories/suggestions/${row.id}/approve`, { user: boss, method: 'POST', body: {}, expected: 404 });
    const other = await db.queryOne("SELECT id FROM profession_suggestions WHERE status = 'pending' ORDER BY id LIMIT 1");
    await api(`/categories/suggestions/${other.id}/approve`, { user: boss, method: 'POST', body: { name_ar: 'إصلاح الساعات' }, expected: 409 });
    // refuse: the reason stays with the administration, the person is told
    await api(`/categories/suggestions/${other.id}/reject`, { user: boss, method: 'POST', body: { reason: 'مهنة غير مناسبة' } });
    const refused = await db.queryOne('SELECT status, reject_reason FROM profession_suggestions WHERE id = ?', [other.id]);
    assert.equal(refused.status, 'rejected');
    assert.equal(refused.reject_reason, 'مهنة غير مناسبة');
    assert.equal((await api('/categories/suggestions?status=rejected', { user: boss })).data.length, 1);
  });


  test('AYK-548: visitor sources: a visit is recorded with its source, place, network and behaviour, never the address; the report ranks them; administrators are not counted', async () => {
    const boss = await account('admin'); const plain = await account('client');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [boss.id]);
    await db.query('DELETE FROM visit_sessions'); await db.query('DELETE FROM geo_city_sa'); await db.query('DELETE FROM geo_asn_flag');
    require('../services/geoRanges').forget();
    const number = ip => require('../services/geoRanges').ipToNumber(ip).toString();
    await db.query('INSERT INTO geo_city_sa (ip_from, ip_to, region, city) VALUES (?, ?, ?, ?)', [number('5.1.2.0'), number('5.1.2.255'), 'منطقة الرياض', 'الرياض']);
    await db.query('INSERT INTO geo_city_sa (ip_from, ip_to, region, city) VALUES (?, ?, ?, ?)', [number('5.1.3.0'), number('5.1.3.255'), 'منطقة مكة المكرمة', 'جدة']);
    await db.query("INSERT INTO geo_asn_flag (ip_from, ip_to, asn, org, kind) VALUES (?, ?, 39386, 'Saudi Telecom Company JSC', 'operator'), (?, ?, 16509, 'Amazon.com, Inc.', 'datacenter')",
      [number('5.1.2.0'), number('5.1.2.255'), number('9.9.9.0'), number('9.9.9.255')]);
    const ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 musical_ly_2023 BytedanceWebview/d8a';
    const track = async (body, { ip, ua = ANDROID, user } = {}) => (await fetch(`${base}/visits/track`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ua, 'X-Forwarded-For': ip, ...(user ? { Authorization: `Bearer ${user.token}` } : {}) }, body: JSON.stringify(body) })).status;
    const sid = tag => `sid_${tag}_${'x'.repeat(14)}`;
    // a real visitor from Riyadh on an operator network, from a paid TikTok ad
    assert.equal(await track({ type: 'start', sid: sid('a'), utm_source: 'tiktok', utm_medium: 'cpc', utm_campaign: 'launch', landing: '/' }, { ip: '5.1.2.7' }), 200);
    assert.equal(await track({ type: 'beat', sid: sid('a'), seconds: 25, taps: 4, pages: 2 }, { ip: '5.1.2.7' }), 200);
    assert.equal(await track({ type: 'funnel', sid: sid('a'), stage: 'opened' }, { ip: '5.1.2.7' }), 200);
    assert.equal(await track({ type: 'funnel', sid: sid('a'), stage: 'requested' }, { ip: '5.1.2.7' }), 200);
    assert.equal(await track({ type: 'funnel', sid: sid('a'), stage: 'failed', message: 'تعذر إرسال الرمز إلى 0551234567' }, { ip: '5.1.2.7' }), 200);
    // a quick exit from Jeddah, with no source (opened inside the TikTok browser)
    await track({ type: 'start', sid: sid('b') }, { ip: '5.1.3.9' });
    // a data-centre network: suspicious whatever it does
    await track({ type: 'start', sid: sid('c'), landing: '/' }, { ip: '9.9.9.9', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' });
    await track({ type: 'beat', sid: sid('c'), seconds: 60, taps: 9, pages: 3 }, { ip: '9.9.9.9', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' });
    // someone else cannot move another visit's numbers
    await track({ type: 'beat', sid: sid('b'), seconds: 500, taps: 50, pages: 9 }, { ip: '5.1.9.9' });
    // an administrator is never counted; a bad id is ignored
    await track({ type: 'start', sid: sid('d') }, { ip: '5.1.2.50', user: boss });
    assert.equal(await track({ type: 'start', sid: 'short' }, { ip: '5.1.2.51' }), 200);
    assert.equal(await track({ type: 'unknown', sid: sid('e') }, { ip: '5.1.2.52' }), 200);
    const rows = await db.query('SELECT * FROM visit_sessions ORDER BY started_at');
    assert.equal(rows.length, 3, 'a, b, c only');
    const a = rows.find(r => r.sid === sid('a')); const b = rows.find(r => r.sid === sid('b')); const c = rows.find(r => r.sid === sid('c'));
    assert.deepEqual([a.source, Number(a.is_paid), a.campaign, a.device, a.os, a.region, a.city, a.network, a.quality], ['tiktok', 1, 'launch', 'mobile', 'Android', 'منطقة الرياض', 'الرياض', 'operator', 'real']);
    assert.equal(Number(a.signup_stage), 2);
    assert.equal(a.signup_error, 'تعذر إرسال الرمز إلى #', 'the number is never kept');
    assert.deepEqual([b.source, b.in_app, b.city, b.quality, Number(b.seconds)], ['tiktok', 'tiktok', 'جدة', 'quick', 0]);
    assert.deepEqual([c.network, c.quality, c.device], ['datacenter', 'suspect', 'desktop']);
    assert.ok(!JSON.stringify(rows).includes('5.1.2.7') && !JSON.stringify(rows).includes('9.9.9.9'), 'no address anywhere in the rows');
    // the report
    await api('/admin/traffic', { user: plain, expected: 403 });
    const report = (await api('/admin/traffic?days=7', { user: boss })).data;
    assert.deepEqual([report.totals.sessions, report.totals.real, report.totals.quick, report.totals.suspect], [3, 1, 1, 1]);
    assert.deepEqual([report.funnel.opened, report.funnel.requested, report.funnel.completed, report.funnel.failed], [1, 1, 0, 1]);
    assert.equal(report.funnel.errors[0].message, 'تعذر إرسال الرمز إلى #');
    assert.equal(report.groups.source[0].key, 'tiktok', 'the source with the most real visitors first');
    assert.deepEqual(report.groups.source[0], { key: 'tiktok', total: 2, real: 1, quick: 1, suspect: 0, signups: 0 });
    assert.equal(report.groups.region[0].key, 'منطقة الرياض');
    assert.ok(report.groups.region.some(r => r.key === 'غير معروف' && r.suspect === 1));
    assert.ok(report.groups.network.some(r => r.key === 'datacenter' && r.suspect === 1));
    assert.ok(report.groups.hour.length >= 1 && report.groups.day.length === 1);
    assert.deepEqual(report.sources.sort(), ['direct', 'tiktok']);
    // the time and the date: every day of the period (the quiet ones as zeros), and the latest visits line by line
    assert.equal(report.timeline.length, 7);
    assert.deepEqual(report.timeline.map(d => d.total).slice(0, 6), [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(report.timeline[6], { key: report.timeline[6].key, total: 3, real: 1, quick: 1, suspect: 1, signups: 0 });
    assert.equal((await api('/admin/traffic?days=30', { user: boss })).data.timeline.length, 30);
    assert.equal((await api('/admin/traffic?days=1', { user: boss })).data.timeline.length, 1);
    assert.equal(report.daily_counter.length, 7);
    assert.equal(report.problems.count, 0, 'nothing failed while recording');
    assert.equal(report.recent.length, 3);
    assert.ok(report.recent.every(r => r.started_at && r.source && r.quality && !('sid' in r) && !('visitor_key' in r)), 'with its time, and nothing that identifies the visitor');
    assert.deepEqual(report.recent.map(r => r.started_at).slice().sort().reverse(), report.recent.map(r => r.started_at), 'newest first');
    const only = (await api('/admin/traffic?days=7&source=direct', { user: boss })).data;
    assert.equal(only.totals.sessions, 1);
    assert.equal((await api('/admin/traffic?days=5', { user: boss })).data.days, 7, 'an unknown period is a week');
  });


  test('AYK-549: the administration sees what a provider does: professions in the list and the details; a provider with none shows what they wrote', async () => {
    const boss = await account('admin'); const withJob = await account('provider'); const writer = await account('client'); const plain = await account('client');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [boss.id]);
    await db.query("UPDATE users SET full_name = 'مقدم بمهنة' WHERE id = ?", [withJob.id]);
    await db.query("UPDATE users SET full_name = 'يكتب مهنته' WHERE id = ?", [writer.id]);
    await db.query('DELETE FROM profession_suggestions');
    const category = await db.queryOne('SELECT id, name_ar FROM categories WHERE deleted_at IS NULL AND is_active = 1 ORDER BY id LIMIT 1');
    const services = await db.query('SELECT id, name_ar FROM services WHERE category_id = ? AND deleted_at IS NULL ORDER BY id LIMIT 2', [category.id]);
    const ids = services.map(s => Number(s.id));
    await db.query('DELETE FROM provider_profiles WHERE user_id IN (?, ?)', [withJob.id, writer.id]);
    await db.query('INSERT INTO provider_profiles (user_id, category_id, service_ids, business_name, experience_years) VALUES (?, ?, ?, ?, 7)', [withJob.id, category.id, JSON.stringify(ids), 'نشاط الاختبار']);
    // a client turns into a provider at sign-up writing their own profession: no service chosen, what they wrote is kept as their request
    const area = await db.queryOne('SELECT c.id AS city_id, d.id AS district_id FROM cities c JOIN districts d ON d.city_id = c.id ORDER BY c.id LIMIT 1');
    await db.query('UPDATE users SET city_id = ?, district_id = ? WHERE id = ?', [area.city_id, area.district_id, writer.id]);
    await api('/users/me/role', { user: writer, method: 'PUT', body: { role: 'provider', quick: true, service_ids: [], suggested_profession: 'مصلح ساعات' } });
    const kept = await db.queryOne("SELECT name, status FROM profession_suggestions WHERE user_id = ?", [writer.id]);
    assert.deepEqual([kept.name, kept.status], ['مصلح ساعات', 'pending'], 'what the provider wrote is kept for the administration');

    // the list says what each provider does, or that they have none and what they wrote
    const list = (await api('/users?role=provider&limit=100', { user: boss })).data;
    const a = list.find(u => u.id === withJob.id); const b = list.find(u => u.id === writer.id);
    assert.deepEqual(a.professions.professions.map(p => p.name), [category.name_ar]);
    assert.deepEqual(b.professions, { professions: [], pending: ['مصلح ساعات'] });
    const clientRow = (await api('/users?role=client&limit=100', { user: boss })).data.find(u => u.id === plain.id);
    assert.equal(clientRow.professions, null, 'a plain requester has no professions line');

    // the details: the account, each profession with the services under it, the profile, the activity, what they asked for
    await api(`/users/${withJob.id}/details`, { user: plain, expected: 403 });
    await api('/users/99999999/details', { user: boss, expected: 404 });
    const one = (await api(`/users/${withJob.id}/details`, { user: boss })).data;
    assert.equal(one.user.full_name, 'مقدم بمهنة');
    assert.equal(one.provider.professions.length, 1);
    assert.equal(one.provider.professions[0].name, category.name_ar);
    assert.deepEqual(one.provider.professions[0].services.map(s => Number(s.id)).sort((x, y) => x - y), ids);
    assert.equal(one.provider.profile.business_name, 'نشاط الاختبار');
    assert.equal(Number(one.provider.profile.experience_years), 7);
    assert.equal(typeof one.activity.requests, 'number');
    assert.ok(!JSON.stringify(one).includes('password'), 'never a password or its hash');
    const none = (await api(`/users/${writer.id}/details`, { user: boss })).data;
    assert.deepEqual(none.provider.professions, []);
    assert.deepEqual(none.provider.suggestions.map(s => [s.name, s.status]), [['مصلح ساعات', 'pending']]);
    // approving what they wrote does not add it to their account by itself: the list still tells the truth
    assert.equal((await api(`/users/${plain.id}/details`, { user: boss })).data.provider.professions.length, 0);
  });


  test('AYK-550: the periodic maintenance: it finds broken links, wrong or missing data and cleans only what has expired', async () => {
    const boss = await account('admin'); const plain = await account('client'); const stranger = await account('provider');
    await db.query('UPDATE users SET is_super_admin = 1 WHERE id = ?', [boss.id]);
    await db.query('DELETE FROM maintenance_runs');
    // a provider with no profession, a phone used by two accounts, a conversation with one side, an empty profession
    await db.query('DELETE FROM provider_profiles WHERE user_id = ?', [stranger.id]);
    await db.query("INSERT INTO provider_profiles (user_id, category_id, service_ids) VALUES (?, NULL, '[]'::jsonb)", [stranger.id]);
    await db.query("UPDATE users SET phone = '0511111111' WHERE id IN (?, ?)", [plain.id, stranger.id]);
    const lonely = (await db.query("INSERT INTO conversations (title) VALUES ('وحيدة') RETURNING id"))[0].id || (await db.queryOne("SELECT id FROM conversations WHERE title = 'وحيدة'")).id;
    await db.query('INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)', [lonely, plain.id]);
    const empty = (await db.query("INSERT INTO categories (name_ar, slug, is_active) VALUES ('مهنة بلا خدمات للصيانة', 'maintenance-empty', 1) RETURNING id"))[0];
    // the verification SMS: codes asked and never used, the link down, the text naming another site
    await db.query('DELETE FROM phone_codes');
    for (let i = 0; i < 6; i += 1) await db.query("INSERT INTO phone_codes (phone, purpose, code_hash, expires_at) VALUES (?, 'signup', 'x', CURRENT_TIMESTAMP + INTERVAL '5 minutes')", [`05000000${i}0`]);
    await db.query("UPDATE sms_health_state SET status = 'down', fail_streak = 3, last_check_at = CURRENT_TIMESTAMP, last_error = 'timeout' WHERE id = 1").catch(() => {});
    await db.query("INSERT INTO sms_health_state (id, status, fail_streak, last_check_at, last_error) VALUES (1, 'down', 3, CURRENT_TIMESTAMP, 'timeout') ON CONFLICT (id) DO NOTHING");
    await db.query("DELETE FROM ui_text_overrides WHERE text_key = 'auth.sms_otp'");
    await db.query("INSERT INTO ui_text_overrides (lang, text_key, text_value) VALUES ('ar', 'auth.sms_otp', 'رمزك {{code}} - jdtna.sa')");
    // what has expired, and what must stay
    await db.query("INSERT INTO phone_codes (phone, purpose, code_hash, expires_at) VALUES ('0599999991', 'signup', 'old', CURRENT_TIMESTAMP - INTERVAL '3 days')");
    await db.query("DELETE FROM auth_rate_limits WHERE key LIKE 'maint-%'");
    await db.query("INSERT INTO auth_rate_limits (key, total_hits, reset_at) VALUES ('maint-old', 3, CURRENT_TIMESTAMP - INTERVAL '1 hour'), ('maint-live', 3, CURRENT_TIMESTAMP + INTERVAL '1 hour')");
    await db.query('DELETE FROM notifications WHERE user_id = ?', [plain.id]);
    await db.query(`INSERT INTO notifications (user_id, type, title, is_read, created_at) VALUES (?, 'x', 'old read', 1, CURRENT_TIMESTAMP - INTERVAL '200 days'),
      (?, 'x', 'old unread', 0, CURRENT_TIMESTAMP - INTERVAL '200 days'), (?, 'x', 'new read', 1, CURRENT_TIMESTAMP - INTERVAL '2 days')`, [plain.id, plain.id, plain.id]);

    await api('/admin/maintenance', { user: plain, expected: 403 });
    await api('/admin/maintenance/run', { user: plain, method: 'POST', body: {}, expected: 403 });
    assert.equal((await api('/admin/maintenance', { user: boss })).data.latest, null, 'nothing has run yet');
    const ran = (await api('/admin/maintenance/run', { user: boss, method: 'POST', body: {} })).data.latest;
    const by = Object.fromEntries(ran.checks.map(c => [c.key, c]));
    assert.ok(ran.checks.length >= 20, 'every check ran');
    assert.equal(by.sms_link.status, 'fail', 'the SMS link is down');
    assert.match(by.sms_link.detail, /timeout/);
    assert.equal(by.otp_delivery.status, 'fail', 'codes issued and none used');
    assert.equal(by.otp_text.status, 'fail', 'the verification text names another site');
    assert.equal(by.sms_provider.status, 'warn', 'no SMS provider is active (a warning outside production)');
    assert.equal(by.providers_without_profession.status, 'warn');
    assert.equal(by.duplicate_phones.status, 'warn');
    assert.equal(by.conversations_incomplete.status, 'warn');
    assert.equal(by.categories_without_services.status, 'warn');
    assert.equal(by.requests_by_status.status, 'ok');
    assert.equal(by.providers_vs_profiles.status, 'ok');
    assert.ok(ran.checks.every(c => ['ok', 'warn', 'fail'].includes(c.status) && c.detail && c.group), 'each check says what it found');
    // the cleanup deleted what expired and nothing else
    const gone = Object.fromEntries(ran.cleaned.map(c => [c.label, c.deleted]));
    assert.ok(gone['رموز التحقق بالجوال المنتهية (أقدم من يوم)'] >= 1);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM phone_codes WHERE code_hash = 'old'")).n), 0, 'the expired code is gone');
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM phone_codes WHERE code_hash = 'x'")).n), 6, 'the codes still valid stay');
    assert.deepEqual((await db.query("SELECT key FROM auth_rate_limits WHERE key LIKE 'maint-%'")).map(r => r.key), ['maint-live']);
    assert.deepEqual((await db.query('SELECT title FROM notifications WHERE user_id = ? ORDER BY title', [plain.id])).map(r => r.title), ['new read', 'old unread'], 'only the old READ notice goes');
    assert.equal(ran.cleaned.filter(c => c.error).length, 0, 'every cleanup step ran');
    // the report is kept, the administration is told, and the history lists it
    const again = (await api('/admin/maintenance', { user: boss })).data;
    assert.equal(again.latest.id, ran.id);
    assert.equal(again.history.length, 1);
    assert.ok(again.latest.fail >= 3 && again.latest.warn >= 4);
    const told = (await api('/notifications?scope=admin', { user: boss })).data.find(n => n.type === 'maintenance');
    assert.match(told.title, /الصيانة الدورية: \d+ خلل يحتاج إصلاحًا/);
    assert.equal(told.link, '/admin/maintenance');
    // a clean second run after the faults are fixed
    await db.query("UPDATE sms_health_state SET status = 'up', fail_streak = 0 WHERE id = 1");
    await db.query("UPDATE phone_codes SET consumed_at = CURRENT_TIMESTAMP WHERE code_hash = 'x'");
    await db.query("DELETE FROM ui_text_overrides WHERE text_key = 'auth.sms_otp'");
    const second = (await api('/admin/maintenance/run', { user: boss, method: 'POST', body: {} })).data.latest;
    const by2 = Object.fromEntries(second.checks.map(c => [c.key, c]));
    assert.deepEqual([by2.sms_link.status, by2.otp_delivery.status, by2.otp_text.status], ['ok', 'ok', 'ok']);
    assert.equal((await api('/admin/maintenance', { user: boss })).data.history.length, 2);
  });


  test('AYK-550: every endpoint the client calls exists on the server (no link to nothing)', async () => {
    const fs = require('node:fs'); const path = require('node:path');
    const dir = path.join(__dirname, '../../client/src');
    const files = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(jsx?|mjs)$/.test(e.name)) files.push(f); } })(dir);
    const calls = new Map();
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(?:api|axios)\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/g)) {
        // a parameter in the path is any id; a last segment that is an action name (`/${action}`) is tried with the names the page uses
        const raw = m[3].split(/[?#]/)[0].replace(/\$\{encodeURIComponent\(([^)]*)\)\}/g, '${$1}');
        if (/\/\$\{action\}$/.test(raw)) { for (const action of ['complete', 'cancel']) calls.set(`${m[1].toUpperCase()} ${raw.replace(/\$\{action\}$/, action).replace(/\$\{[^}]*\}/g, '1')}`, path.relative(dir, file)); continue; }
        let route = raw.replace(/\$\{[^}]*\}/g, '1');
        if (route.includes('${') || route.includes('`')) continue;
        calls.set(`${m[1].toUpperCase()} ${route}`, path.relative(dir, file));
      }
    }
    assert.ok(calls.size > 150, `found ${calls.size} calls`);
    const missing = [];
    const gone = require('../utils/i18n').translate('en', 'route_not_found');
    for (const [call, file] of calls) {
      const [method, route] = call.split(' ');
      const response = await fetch(`${base}${route}`, { method, headers: { 'Accept-Language': 'en', 'Content-Type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
      const body = await response.json().catch(() => ({}));
      if (response.status === 404 && body.message === gone) missing.push(`${call}  (${file})`);
    }
    assert.deepEqual(missing, [], `the client calls routes the server does not have:\n${missing.join('\n')}`);
  });

}
