// AYK-532 (the owner: «إثبات ملكية النطاق» for the Saudi Business Center, set from the admin panel with no code change).
// The token is read from whatever the administrator pastes (the whole <meta> tag, the DNS-record form `domain-verification=…`, or the
// bare token), checked against a strict alphabet (so nothing can be injected into the page head), kept in the settings table under
// `verify:domain`, and written into the <head> of the pages the server itself sends (the home page and the search pages through
// /api/seo/page, and the app shell when Express serves it): the platform's crawler does not run JavaScript.
// The token is public by nature (it appears in the page source): not secret, not encrypted.
const { query, queryOne } = require('../config/database');
const Setting = require('../models/Setting');

const KEY = 'verify:domain';
const TOKEN = /^[A-Za-z0-9._:-]{8,200}$/;
const TTL_MS = 10 * 1000;
const INVALID = 'الرمز غير صالح: الصق الرمز أو الوسم كما يظهر في منصة المركز السعودي للأعمال';
// Tokens kept in the code for domains the owner holds; shown with the administrator's, never twice.
const FIXED_TOKENS = ['19e126edde9457ce741a3d0d04c4d79e336663d78c0ca2fffbaacc9e30f218fc', '029acd849e9b54ac1f5ce41f4ea625bd0708b9d855aec78b1776831e24609efc'];

// The token inside any of the three forms, or throws INVALID. An empty text means «remove» and returns ''.
function extractToken(input) {
  const raw = String(input ?? '').replace(/\0/g, '').trim();
  if (!raw) return '';
  let candidate = raw;
  if (/^</.test(raw)) {
    // A whole tag: it must be exactly one <meta name="domain-verification" content="…"> (any quotes, any attribute order, optional "/").
    const tag = raw.match(/^<meta\s+([^<>]*?)\s*\/?>$/i);
    if (!tag) throw new Error(INVALID);
    const attrs = {};
    const pair = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    for (const m of tag[1].matchAll(pair)) attrs[m[1].toLowerCase()] = m[2] ?? m[3];
    if (tag[1].replace(pair, '').trim() !== '') throw new Error(INVALID); // nothing but well-formed attributes
    if (String(attrs.name || '').toLowerCase() !== 'domain-verification' || !attrs.content) throw new Error(INVALID);
    candidate = attrs.content;
  } else if (/^domain-verification\s*=/i.test(raw)) {
    candidate = raw.replace(/^domain-verification\s*=\s*/i, '').replace(/^"(.*)"$/, '$1');
  }
  candidate = candidate.trim();
  if (!TOKEN.test(candidate)) throw new Error(INVALID);
  return candidate;
}

let cached = { at: 0, token: '' };
async function refresh({ force = false } = {}) {
  if (!force && Date.now() - cached.at < TTL_MS) return cached.token;
  let token = '';
  try {
    const row = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [KEY]);
    const value = String(row?.setting_value || '').trim();
    if (TOKEN.test(value)) token = value;
  } catch (_) { token = ''; }
  cached = { at: Date.now(), token };
  return token;
}
const current = () => cached.token;

async function get() { return refresh({ force: true }); }

async function save(input, adminId) {
  const token = extractToken(input);
  if (!token) {
    await query('DELETE FROM settings WHERE setting_key = ?', [KEY]);
  } else {
    await Setting.set(KEY, token, 'string', 'verification', false, 'رمز إثبات ملكية النطاق (المركز السعودي للأعمال)');
  }
  Setting.forgetSnapshot();
  cached = { at: 0, token: '' };
  await query("INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, ?, 'setting', 0, ?)",
    [adminId, token ? 'admin.domain_verification.save' : 'admin.domain_verification.remove', token ? `رمز إثبات ملكية النطاق: حُفظ (${token.slice(0, 6)}…)` : 'رمز إثبات ملكية النطاق: حُذف']).catch(() => {});
  return token;
}

const escAttr = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tagFor = token => `<meta name="domain-verification" content="${escAttr(token)}">`;

// Puts the tags in the <head> of a page: the administrator's token and the fixed ones, each once, none that the page already has.
function inject(html, token = current()) {
  if (typeof html !== 'string') return html;
  const present = new Set([...html.matchAll(/<meta\s+[^>]*name=["']domain-verification["'][^>]*>/gi)]
    .map(m => (m[0].match(/content=["']([^"']*)["']/i) || [])[1]).filter(Boolean));
  const wanted = [token, ...FIXED_TOKENS].filter(Boolean).filter((t, i, all) => all.indexOf(t) === i && TOKEN.test(t) && !present.has(t));
  if (!wanted.length || !html.includes('</head>')) return html;
  return html.replace('</head>', `    ${wanted.map(tagFor).join('\n    ')}\n  </head>`);
}

module.exports = { KEY, TOKEN, INVALID, FIXED_TOKENS, extractToken, refresh, current, get, save, inject, tagFor };
