// AYK-531 (the owner: the confirmations of completion are sent by the administration; and a «not done» answer or a rating under five
// stars is asked «why?»). The administration's words about one request, with one person, live in one support thread
// (topic «admin», request_id), so the person finds them in «رسائلي» as messages from the administration, in their language, and what
// they answer reaches the administration's inbox («رسائل المستخدمين») with a notice.
const { query, queryOne } = require('../config/database');
const notificationService = require('./notificationService');
const { hasPermission } = require('../middleware/roleCheck');
const { translate } = require('../utils/i18n');

const text = value => (typeof value === 'string' ? value.replace(/\0/g, '').trim() : '');

async function langOf(userId) {
  const row = await queryOne('SELECT ui_lang FROM users WHERE id = ?', [userId]).catch(() => null);
  return row?.ui_lang || 'ar';
}

// The thread of one person about one request (created on first use).
async function threadFor(userId, requestId) {
  const found = await queryOne("SELECT id FROM support_tickets WHERE user_id = ? AND request_id = ? AND topic = 'admin' ORDER BY id LIMIT 1", [userId, requestId]);
  if (found) return found.id;
  const made = await query("INSERT INTO support_tickets (user_id, topic, status, request_id) VALUES (?, 'admin', 'open', ?)", [userId, requestId]);
  return made.insertId;
}

// The administration says something (already in the person's language).
async function adminSays(userId, requestId, body) {
  const ticketId = await threadFor(userId, requestId);
  await query('INSERT INTO support_messages (ticket_id, sender_id, from_admin, body) VALUES (?, NULL, 1, ?)', [ticketId, text(body).slice(0, 4000)]);
  await query("UPDATE support_tickets SET user_unread = user_unread + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [ticketId]);
  return ticketId;
}

// The administrators who read «رسائل المستخدمين» (the users permission).
async function readers() {
  const rows = await query("SELECT id, is_super_admin, permissions FROM users WHERE (role = 'admin' OR COALESCE(to_jsonb(users)->>'is_admin', '0') IN ('1', 'true')) AND is_active = 1 AND is_blocked = 0 AND deleted_at IS NULL").catch(() => []);
  return rows.filter(row => {
    let permissions = row.permissions;
    if (typeof permissions === 'string') { try { permissions = JSON.parse(permissions); } catch (_) { permissions = []; } }
    return hasPermission({ ...row, role: 'admin', is_super_admin: Number(row.is_super_admin) ? 1 : 0, permissions: Array.isArray(permissions) ? permissions : [] }, 'users.manage');
  });
}

// The person answers: it joins the thread and reaches the administration with a notice.
async function userSays(userId, requestId, body, { title = 'ردّ على سؤال الإدارة' } = {}) {
  const ticketId = await threadFor(userId, requestId);
  const clean = text(body).slice(0, 4000);
  await query('INSERT INTO support_messages (ticket_id, sender_id, from_admin, body) VALUES (?, ?, 0, ?)', [ticketId, userId, clean]);
  await query("UPDATE support_tickets SET admin_unread = admin_unread + 1, status = 'open', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [ticketId]);
  require('./contentTranslation').prepare(clean, 'ar');
  await notificationService.broadcast((await readers()).map(r => r.id), { type: 'support_new', title, body: clean.slice(0, 120), link: `/admin/support/${ticketId}` });
  return ticketId;
}

// A question of the administration in the person's language, then their answer.
async function ask(userId, requestId, key, vars) {
  return adminSays(userId, requestId, translate(await langOf(userId), key, vars));
}

module.exports = { adminSays, userSays, ask, threadFor, readers, langOf };
