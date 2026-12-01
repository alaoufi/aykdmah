// AYK-527 (the owner: the SMS provider account and its set-up from the admin panel, no code): ready templates for the providers
// the site uses, and the one function that turns a saved set-up + a key + a phone + a text into the HTTP request to send.
// Nothing here talks to the network or to the database, so a test can compare every request with the expected one.
const net = require('node:net');

const PHONE_FORMATS = ['9665', '+9665', '05'];
const AUTH_MODES = ['bearer', 'header', 'field', 'none'];
const FORMATS = ['json', 'form'];

// The fields every template fills. A visitor-facing word never appears here (the admin area is Arabic only).
const TEMPLATES = {
  taqnyat: {
    label: 'تقنيات (Taqnyat)',
    api_url: 'https://api.taqnyat.sa/v1/messages', auth_mode: 'bearer', auth_name: '', format: 'json',
    phone_field: 'recipients', phone_list: true, phone_format: '9665', message_field: 'body', sender_field: 'sender', username_field: '',
    success_field: 'statusCode', success_values: '201', extra_fields: '',
  },
  unifonic: {
    label: 'يونيفونك (Unifonic)',
    api_url: 'https://el.cloud.unifonic.com/rest/SMS/messages', auth_mode: 'field', auth_name: 'AppSid', format: 'form',
    phone_field: 'Recipient', phone_list: false, phone_format: '9665', message_field: 'Body', sender_field: 'SenderID', username_field: '',
    success_field: 'success', success_values: 'true', extra_fields: '',
  },
  msegat: {
    label: 'مسجات (Msegat)',
    api_url: 'https://www.msegat.com/gw/sendsms.php', auth_mode: 'field', auth_name: 'apiKey', format: 'json',
    phone_field: 'numbers', phone_list: false, phone_format: '9665', message_field: 'msg', sender_field: 'userSender', username_field: 'userName',
    success_field: 'code', success_values: '1,M0000', extra_fields: '',
  },
  custom: {
    label: 'مزوّد آخر (مخصص)',
    api_url: '', auth_mode: 'bearer', auth_name: '', format: 'json',
    phone_field: 'to', phone_list: false, phone_format: '9665', message_field: 'message', sender_field: 'sender', username_field: '',
    success_field: '', success_values: '', extra_fields: '',
  },
};

// The API address is accepted only when it can never point at something inside the server's own network (SSRF): https, no user
// or password, port 443 or none, a public name with a dot, never an IP, localhost, or a private-looking suffix.
function safeApiUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch (_) { throw new Error('رابط الواجهة غير صالح'); }
  const host = url.hostname.toLowerCase();
  const bad = url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')
    || net.isIP(host.replace(/^\[|\]$/g, '')) || host.startsWith('[') || host === 'localhost' || !host.includes('.')
    || /\.(local|internal|lan|home|corp|localhost|intranet)$/.test(host) || !/^[a-z0-9.-]+$/.test(host);
  if (bad) throw new Error('رابط الواجهة يجب أن يكون https بنطاق عام (لا IP ولا localhost ولا منفذ غير 443 ولا اسم مستخدم)');
  return url.toString();
}

// 9665xxxxxxxx | +9665xxxxxxxx | 05xxxxxxxx, from whatever the site stored (+9665…, 05…, 5…, 009665…).
function formatPhone(raw, format = '9665') {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 10) digits = `966${digits.slice(1)}`;
  else if (digits.startsWith('5') && digits.length === 9) digits = `966${digits}`;
  if (format === '+9665') return `+${digits}`;
  if (format === '05') return digits.startsWith('966') ? `0${digits.slice(3)}` : digits;
  return digits;
}

function parseExtra(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const at = line.indexOf('=');
    if (at < 1) continue;
    const name = line.slice(0, at).trim();
    if (name) out[name] = line.slice(at + 1).trim();
  }
  return out;
}

// The request to send. `config` is a saved set-up (see TEMPLATES for the fields), `apiKey` the plain key.
function buildRequest({ config, apiKey, to, message }) {
  const url = safeApiUrl(config.api_url);
  const headers = { Accept: 'application/json' };
  const fields = { ...parseExtra(config.extra_fields) };
  const phone = formatPhone(to, config.phone_format);
  if (config.phone_field) fields[config.phone_field] = config.phone_list ? [phone] : phone;
  if (config.message_field) fields[config.message_field] = message;
  if (config.sender_field && config.sender) fields[config.sender_field] = config.sender;
  if (config.username_field && config.username) fields[config.username_field] = config.username;
  if (config.auth_mode === 'bearer') headers.Authorization = `Bearer ${apiKey}`;
  else if (config.auth_mode === 'header' && config.auth_name) headers[config.auth_name] = apiKey;
  else if (config.auth_mode === 'field' && config.auth_name) fields[config.auth_name] = apiKey;
  let body;
  if (config.format === 'form') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)])).toString();
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  return { url, method: 'POST', headers, body };
}

// Did the provider accept it? A non-2xx answer fails; with a success field set, its value must be one of the accepted ones.
function judgeResponse(config, status, text) {
  if (status < 200 || status > 299) return { ok: false, reason: `رد المزوّد برمز ${status}` };
  const field = String(config.success_field || '').trim();
  if (!field) return { ok: true };
  let data;
  try { data = JSON.parse(text); } catch (_) { return { ok: false, reason: 'رد المزوّد ليس JSON وحقل النجاح مطلوب' }; }
  const value = field.split('.').reduce((node, key) => (node == null ? undefined : node[key]), data);
  const accepted = String(config.success_values || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  if (value === undefined || !accepted.includes(String(value).toLowerCase())) return { ok: false, reason: 'لم يؤكد المزوّد نجاح الإرسال (حقل النجاح لا يطابق القيم المقبولة)' };
  return { ok: true };
}

module.exports = { TEMPLATES, PHONE_FORMATS, AUTH_MODES, FORMATS, safeApiUrl, formatPhone, parseExtra, buildRequest, judgeResponse };
