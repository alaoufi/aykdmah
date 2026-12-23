// AYK-530 (the owner: messages from the administration to providers: one provider found by phone, a whole profession, or everyone;
// written in Arabic, read by each in their own language; with a "replies allowed" choice, who received it, and their rating).
// Each recipient gets an ordinary support thread (so reading, replying and the per-reader translation already exist) that points to its broadcast.
const { query, queryOne, transaction } = require('../config/database');
const notificationService = require('./notificationService');
const contentTranslation = require('./contentTranslation');

const AUDIENCES = ['users', 'category', 'filter', 'all'];
const MAX_USERS = 50;
const text = value => (typeof value === 'string' ? value.replace(/\0/g, '').trim() : '');
const ACTIVE = "u.role = 'provider' AND u.is_active = 1 AND u.is_blocked = 0 AND u.deleted_at IS NULL";

// The providers an audience means: [{ id, ui_lang }].
async function audience({ audience: kind, category_id, region_id, user_ids }) {
  if (kind === 'all') return query(`SELECT u.id, u.ui_lang FROM users u WHERE ${ACTIVE} ORDER BY u.id`);
  if (kind === 'category' || kind === 'filter') {
    // A profession and/or a region (the region of the provider's city); at least one of them.
    const id = Number(category_id), region = Number(region_id);
    const hasCategory = Number.isSafeInteger(id) && id > 0, hasRegion = Number.isSafeInteger(region) && region > 0;
    if (!hasCategory && !hasRegion) return [];
    const where = [ACTIVE]; const params = [];
    if (hasCategory) { where.push('(pp.category_id = ? OR EXISTS (SELECT 1 FROM services s WHERE s.category_id = ? AND pp.service_ids @> to_jsonb(s.id)))'); params.push(id, id); }
    if (hasRegion) { where.push('c.region_id = ?'); params.push(region); }
    return query(`SELECT u.id, u.ui_lang FROM users u LEFT JOIN provider_profiles pp ON pp.user_id = u.id LEFT JOIN cities c ON c.id = u.city_id
      WHERE ${where.join(' AND ')} ORDER BY u.id`, params);
  }
  if (kind === 'users') {
    const ids = [...new Set((Array.isArray(user_ids) ? user_ids : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))].slice(0, MAX_USERS);
    if (!ids.length) return [];
    return query(`SELECT u.id, u.ui_lang FROM users u WHERE ${ACTIVE} AND u.id IN (${ids.map(() => '?').join(',')}) ORDER BY u.id`, ids);
  }
  return [];
}

// Find a provider by phone number (any form: +9665…, 05…, 5…) or by name.
async function searchProviders(q) {
  const term = text(q).slice(0, 60);
  if (term.length < 3) return [];
  const digits = term.replace(/\D/g, '');
  if (digits.length >= 4) {
    const tail = digits.replace(/^(00)?966/, '').replace(/^0/, '');
    return query(`SELECT u.id, u.full_name, u.phone, u.ui_lang FROM users u
      WHERE ${ACTIVE} AND REGEXP_REPLACE(COALESCE(u.phone, ''), '[^0-9]', '', 'g') LIKE ? ORDER BY u.id LIMIT 20`, [`%${tail}%`]);
  }
  // AYK-566: the site's one way to search (ة/ه, أ/ا, ي/ى, التشكيل…); every typed word must be in the name.
  const named = require('../utils/searchFold').wordsCondition(term, ['u.full_name']);
  if (!named) return [];
  return query(`SELECT u.id, u.full_name, u.phone, u.ui_lang FROM users u WHERE ${ACTIVE} AND ${named.sql} ORDER BY u.id LIMIT 20`, named.params);
}

const preview = async options => (await audience(options)).length;

// Title and body for one language, translated once per language (the memory keeps them).
async function inLanguage(title, body, lang, cache) {
  if (!cache.has(lang)) {
    const [t, b] = await Promise.all([contentTranslation.forReader(title, lang), contentTranslation.forReader(body, lang)]);
    cache.set(lang, { title: t.text, body: b.text });
  }
  return cache.get(lang);
}

async function send({ title, body, audience: kind, category_id, region_id, user_ids, replies_allowed, adminId }) {
  title = text(title).slice(0, 200); body = text(body);
  if (!title || !body || body.length > 4000) throw Object.assign(new Error('اكتب عنوان الرسالة ونصها (حتى 4000 حرف)'), { status: 400 });
  if (!AUDIENCES.includes(kind)) throw Object.assign(new Error('اختر من تصل إليه الرسالة'), { status: 400 });
  const recipients = await audience({ audience: kind, category_id, region_id, user_ids });
  if (!recipients.length) throw Object.assign(new Error('لا يوجد مقدمو خدمة بهذا الاختيار'), { status: 400 });
  const replies = replies_allowed ? 1 : 0;
  const inserted = await query(`INSERT INTO admin_broadcasts (title, body, audience, category_id, region_id, replies_allowed, recipients_count, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [title, body, kind, Number(category_id) > 0 ? Number(category_id) : null, Number(region_id) > 0 ? Number(region_id) : null, replies, recipients.length, adminId]);
  const broadcast = { id: inserted.insertId };
  const cache = new Map();
  let delivered = 0;
  for (const recipient of recipients) {
    const lang = contentTranslation.LANGS.includes(recipient.ui_lang) ? recipient.ui_lang : 'ar';
    try {
      const ticketId = await transaction(async conn => {
        const [ticket] = await conn.execute(`INSERT INTO support_tickets (user_id, topic, status, user_unread, admin_unread, broadcast_id)
          VALUES (?, 'broadcast', ?, 1, 0, ?)`, [recipient.id, replies ? 'open' : 'answered', broadcast.id]);
        await conn.execute('INSERT INTO support_messages (ticket_id, sender_id, from_admin, body) VALUES (?, ?, 1, ?)', [ticket.insertId, adminId, body]);
        await conn.execute('INSERT INTO admin_broadcast_recipients (broadcast_id, user_id, ticket_id, lang) VALUES (?, ?, ?, ?)', [broadcast.id, recipient.id, ticket.insertId, lang]);
        return ticket.insertId;
      });
      const words = await inLanguage(title, body, lang, cache);
      await notificationService.notifyUser(recipient.id, { type: 'admin_message', title: words.title.slice(0, 120), body: words.body.slice(0, 160), link: `/support/${ticketId}`, data: { broadcast_id: broadcast.id } });
      delivered += 1;
    } catch (_) { /* one failure must not stop the others; the recipients table shows who got it */ }
  }
  await query('UPDATE admin_broadcasts SET recipients_count = ? WHERE id = ?', [delivered, broadcast.id]);
  return { id: broadcast.id, recipients: delivered, skipped: recipients.length - delivered };
}

async function list() {
  return query(`SELECT b.*, c.name_ar AS category_name, rg.name_ar AS region_name,
      (SELECT COUNT(*) FROM admin_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.read_at IS NOT NULL) AS read_count,
      (SELECT COUNT(*) FROM admin_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.rating IS NOT NULL) AS rating_count,
      (SELECT ROUND(AVG(r.rating)::numeric, 2) FROM admin_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.rating IS NOT NULL) AS rating_avg,
      (SELECT COUNT(*) FROM support_messages m JOIN support_tickets t ON t.id = m.ticket_id WHERE t.broadcast_id = b.id AND m.from_admin = 0) AS replies_count
    FROM admin_broadcasts b LEFT JOIN categories c ON c.id = b.category_id LEFT JOIN regions rg ON rg.id = b.region_id ORDER BY b.id DESC LIMIT 100`);
}

async function detail(id) {
  const broadcast = (await list()).find(row => Number(row.id) === Number(id));
  if (!broadcast) return null;
  broadcast.recipients = await query(`SELECT r.user_id, r.ticket_id, r.lang, r.read_at, r.rating, r.rated_at, u.full_name, u.phone,
      (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = r.ticket_id AND m.from_admin = 0) AS replies
    FROM admin_broadcast_recipients r JOIN users u ON u.id = r.user_id WHERE r.broadcast_id = ? ORDER BY r.id`, [id]);
  return broadcast;
}

// ---- the recipient's side (the support thread) ----
async function ticketInfo(ticketId, userId) {
  return queryOne(`SELECT b.id, b.title, b.replies_allowed, r.read_at, r.rating FROM support_tickets t
    JOIN admin_broadcasts b ON b.id = t.broadcast_id JOIN admin_broadcast_recipients r ON r.ticket_id = t.id
    WHERE t.id = ? AND t.user_id = ?`, [ticketId, userId]);
}
const markRead = (ticketId, userId) => query('UPDATE admin_broadcast_recipients SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE ticket_id = ? AND user_id = ?', [ticketId, userId]);
async function rate(ticketId, userId, rating) {
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) throw Object.assign(new Error('invalid_data'), { status: 400 });
  const done = await query('UPDATE admin_broadcast_recipients SET rating = ?, rated_at = CURRENT_TIMESTAMP WHERE ticket_id = ? AND user_id = ?', [value, ticketId, userId]);
  return Boolean(done.affectedRows);
}

module.exports = { audience, searchProviders, preview, send, list, detail, ticketInfo, markRead, rate };
