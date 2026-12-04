// AYK-527: the SMS provider account (provider, sender, user name, API key and the request set-up) kept from the admin panel by the
// super administrator, with no code change. When a row exists every SMS of the site goes through it (integrations.resolveActive
// returns `panelAdapter`); when it does not, or it cannot be read, the site sends through the active integration exactly as before.
const { query, queryOne } = require('../config/database');
const { encrypt, decrypt } = require('../utils/encryption');
const templates = require('./integrations/smsTemplates');
const { isPublicAddress } = require('../utils/integrationHttp');
const logger = require('../utils/logger');

const CACHE_MS = 60 * 1000;
const TEST_PER_HOUR = 5;
let cache = null;           // { at, value }
let transport = null;       // replaced by a test; null = the real network

const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const CONFIG_KEYS = ['provider', 'sender', 'username', 'api_url', 'auth_mode', 'auth_name', 'format', 'phone_field', 'phone_list', 'phone_format',
  'message_field', 'sender_field', 'username_field', 'success_field', 'success_values', 'extra_fields'];

// What the panel sent -> a checked set-up. A template fills what the panel left empty.
function normalizeConfig(input = {}) {
  const provider = Object.prototype.hasOwnProperty.call(templates.TEMPLATES, input.provider) ? input.provider : null;
  if (!provider) throw Object.assign(new Error('مزوّد الخدمة غير معروف'), { status: 400 });
  const base = templates.TEMPLATES[provider];
  const config = { provider, sender: clean(input.sender, 40), username: clean(input.username, 80) };
  for (const key of CONFIG_KEYS) {
    if (key in config) continue;
    const given = input[key];
    config[key] = key === 'phone_list' ? (given === undefined ? Boolean(base[key]) : Boolean(given))
      : key === 'extra_fields' ? clean(given ?? base[key], 2000) : clean(given ?? base[key], 300);
  }
  config.api_url = config.api_url || base.api_url;
  try { config.api_url = templates.safeApiUrl(config.api_url); } catch (err) { throw Object.assign(err, { status: 400 }); }
  if (!templates.AUTH_MODES.includes(config.auth_mode)) throw Object.assign(new Error('طريقة إرسال المفتاح غير صالحة'), { status: 400 });
  if (!templates.FORMATS.includes(config.format)) throw Object.assign(new Error('صيغة الطلب غير صالحة'), { status: 400 });
  if (!templates.PHONE_FORMATS.includes(config.phone_format)) throw Object.assign(new Error('صيغة الجوال غير صالحة'), { status: 400 });
  if (['header', 'field'].includes(config.auth_mode) && !config.auth_name) throw Object.assign(new Error('اكتب اسم الترويسة أو الحقل الذي يحمل المفتاح'), { status: 400 });
  if (!config.phone_field || !config.message_field) throw Object.assign(new Error('حقل رقم الجوال وحقل نص الرسالة مطلوبان'), { status: 400 });
  return config;
}

async function row() { return queryOne('SELECT * FROM sms_account WHERE id = 1').catch(() => null); }

// The usable account: { config, apiKey } or null (no row, key unreadable, address no longer safe). Kept in memory for a minute.
async function load({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let value = null;
  const saved = await row();
  if (saved) {
    try {
      const config = JSON.parse(saved.config);
      templates.safeApiUrl(config.api_url);
      const apiKey = saved.api_key_encrypted ? decrypt(saved.api_key_encrypted) : '';
      if (apiKey || config.auth_mode === 'none') value = { config, apiKey };
    } catch (err) { logger.warn('SMS panel account unusable, falling back to the server set-up'); value = null; }
  }
  cache = { at: Date.now(), value };
  return value;
}
const forget = () => { cache = null; };

// What the panel may see: never the key, only its last four characters.
async function status() {
  const saved = await row();
  if (!saved) return { configured: false, templates: publicTemplates() };
  let config = {};
  try { config = JSON.parse(saved.config); } catch (_) { /* shown as empty */ }
  return { configured: true, config, key_last4: saved.key_last4 || '', updated_at: saved.updated_at, templates: publicTemplates() };
}
const publicTemplates = () => Object.fromEntries(Object.entries(templates.TEMPLATES).map(([key, t]) => [key, { ...t }]));

async function save(input, adminId) {
  const config = normalizeConfig(input);
  const existing = await row();
  const newKey = clean(input.api_key, 500);
  if (!newKey && !existing?.api_key_encrypted && config.auth_mode !== 'none') throw Object.assign(new Error('مفتاح الواجهة (API) مطلوب'), { status: 400 });
  const encrypted = newKey ? encrypt(newKey) : existing?.api_key_encrypted || null;
  const last4 = newKey ? newKey.slice(-4) : existing?.key_last4 || null;
  if (existing) await query('UPDATE sms_account SET config = ?, api_key_encrypted = ?, key_last4 = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [JSON.stringify(config), encrypted, last4, adminId]);
  else await query('INSERT INTO sms_account (id, config, api_key_encrypted, key_last4, updated_by) VALUES (1, ?, ?, ?, ?)', [JSON.stringify(config), encrypted, last4, adminId]);
  forget();
  return { config, keyChanged: Boolean(newKey) };
}

async function remove() { await query('DELETE FROM sms_account WHERE id = 1'); forget(); }

// One request to the provider. The address is checked again here and its host must resolve to public addresses only.
async function post(request) {
  if (transport) return transport(request);
  const host = new URL(request.url).hostname;
  const addresses = await require('node:dns').promises.lookup(host, { all: true });
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error('مضيف المزوّد غير متاح');
  const response = await fetch(request.url, { method: 'POST', headers: request.headers, body: request.body, redirect: 'error', signal: AbortSignal.timeout(10000) });
  return { status: response.status, text: await response.text() };
}

async function sendWith(account, { to, message }) {
  const request = templates.buildRequest({ config: account.config, apiKey: account.apiKey, to, message });
  let result;
  try { result = await post(request); }
  catch (err) { throw Object.assign(new Error('تعذر الاتصال بمزوّد الرسائل'), { providerMessage: err.message }); }
  const verdict = templates.judgeResponse(account.config, result.status, result.text);
  if (!verdict.ok) throw Object.assign(new Error(verdict.reason), { providerMessage: verdict.reason });
  return { ok: true };
}

// The adapter integrations.resolveActive('sms') hands to every sender of the site (registration, recovery, admin sign-in...).
const panelAdapter = {
  name: 'panel',
  async send({ to, message }) {
    const account = await load();
    if (!account) throw new Error('حساب الرسائل في اللوحة غير متاح');
    return sendWith(account, { to, message });
  },
  async balance() {
    const account = await load();
    if (!account || account.config.provider !== 'taqnyat') return { supported: false };
    return require('./integrations/sms').taqnyat.balance({ credentials: { token: account.apiKey }, config: {} });
  },
};

// «أرسل رسالة تجربة»: with the saved set-up, to the number the administrator typed, five a day... an hour, per administrator.
async function sendTest({ to, adminId }) {
  const used = Number((await queryOne("SELECT COUNT(*) AS n FROM activity_logs WHERE user_id = ? AND action = 'admin.sms.test' AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'", [adminId]))?.n || 0);
  if (used >= TEST_PER_HOUR) throw Object.assign(new Error('بلغت حد رسائل التجربة (5 في الساعة)'), { status: 429 });
  const account = await load({ fresh: true });
  if (!account) throw Object.assign(new Error('لا يوجد حساب محفوظ في اللوحة'), { status: 409 });
  if (!/^\+?\d{8,15}$/.test(clean(to, 20))) throw Object.assign(new Error('رقم الجوال غير صالح'), { status: 400 });
  await query("INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, 'admin.sms.test', 'sms_account', 1, ?)", [adminId, `تجربة إرسال عبر ${account.config.provider}`]);
  return sendWith(account, { to: clean(to, 20), message: 'رسالة تجربة من «أي خدمة»' });
}


// ---- AYK-540 (the owner: the sender name was approved: «aykdmh.sa»; test the sending with a phone, a text and a sender) ----
const SENDER_KEYS = ['sender', 'sender_name', 'from'];
const cleanSender = value => {
  const sender = clean(value, 40);
  if (!sender || /[\r\n\0]/.test(sender)) throw Object.assign(new Error('اكتب اسم المرسل كما اعتمده المزوّد (حتى 40 حرفًا)'), { status: 400 });
  return sender;
};

// Changes only the sender name of whatever sends the site's SMS now (the panel account, else the active integration); the key stays.
async function setSender(value, adminId) {
  const sender = cleanSender(value);
  const saved = await row();
  if (saved) {
    const config = JSON.parse(saved.config);
    await query('UPDATE sms_account SET config = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [JSON.stringify({ ...config, sender }), adminId]);
    forget();
    return { where: 'panel', provider: config.provider, sender };
  }
  const ApiIntegration = require('../models/ApiIntegration');
  const active = await ApiIntegration.findActive('sms');
  if (!active) throw Object.assign(new Error('لا يوجد مزوّد رسائل مفعّل لتغيير اسم مرسله'), { status: 409 });
  const adapter = require('./integrations').getAdapter('sms', active.provider);
  const key = SENDER_KEYS.find(k => (adapter?.fields || []).some(f => f.key === k));
  if (!key) throw Object.assign(new Error('هذا المزوّد لا يستعمل اسم مرسل'), { status: 409 });
  const full = await ApiIntegration.findById(active.id, { includeSecrets: true });
  await ApiIntegration.update(active.id, { credentials: { ...(full.credentials || {}), [key]: sender } });
  return { where: 'integration', provider: active.provider, sender };
}

// A free test message through whatever sends the site's SMS now, to a phone, with a text and (optionally) another sender name; nothing is saved.
async function sendTestMessage({ to, message, sender, adminId }) {
  const used = Number((await queryOne("SELECT COUNT(*) AS n FROM activity_logs WHERE user_id = ? AND action = 'admin.sms.test' AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'", [adminId]))?.n || 0);
  if (used >= TEST_PER_HOUR) throw Object.assign(new Error('بلغت حد رسائل التجربة (5 في الساعة)'), { status: 429 });
  const phone = clean(to, 20), text = clean(message, 300);
  if (!/^\+?\d{8,15}$/.test(phone)) throw Object.assign(new Error('رقم الجوال غير صالح'), { status: 400 });
  if (!text) throw Object.assign(new Error('اكتب نص الرسالة'), { status: 400 });
  const { adapter, integration } = await require('./integrations').resolveActive('sms');
  if (!adapter || !integration) throw Object.assign(new Error('لا يوجد مزوّد رسائل مفعّل'), { status: 409 });
  const override = clean(sender, 40) ? cleanSender(sender) : '';
  await query("INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, 'admin.sms.test', 'sms_account', 1, ?)",
    [adminId, `تجربة إرسال عبر ${integration.provider}${override ? `، المرسل ${override}` : ''}`]);
  try {
    if (adapter === panelAdapter) {
      const account = await load({ fresh: true });
      await sendWith({ ...account, config: { ...account.config, ...(override ? { sender: override } : {}) } }, { to: phone, message: text });
    } else {
      const key = SENDER_KEYS.find(k => (adapter.fields || []).some(f => f.key === k)) || 'sender';
      const credentials = { ...(integration.credentials || {}), ...(override ? { [key]: override } : {}) };
      await adapter.send({ credentials, config: integration.config || {}, to: phone, message: text });
    }
  } catch (err) {
    throw Object.assign(new Error(`رفض المزوّد الإرسال: ${err.providerMessage || err.message}`), { status: 502 });
  }
  return { provider: integration.provider, sender: override || null };
}

module.exports = { setSender, sendTestMessage, normalizeConfig, load, forget, status, save, remove, sendTest, panelAdapter, sendWith, _setTransport: fn => { transport = fn; } };
