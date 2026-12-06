const { query, queryOne } = require('../config/database');
const { success, created, error, notFound } = require('../utils/apiResponse');
const asyncHandler = require('../utils/asyncHandler');
const notificationService = require('../services/notificationService');
const contentTranslation = require('../services/contentTranslation');
const { hasPermission } = require('../middleware/roleCheck');
const { translate } = require('../utils/i18n');
const { validateCatalog } = require('../utils/catalogValidation');
const { createFromArabicName } = require('./categoryController');

// AYK-547 (the owner: «لم أجد المهنة المناسبة لي… تضاف وتنتظر موافقة الإدارة في الإشعارات»). A requester, a provider or a
// visitor registering writes a profession that is not in the list. It waits for the administration; approving it creates the
// profession (with its translations), refusing it keeps the reason. The person is told the result in their language.
const MAX_PENDING_PER_PERSON = 5;
const key = value => String(value).toLowerCase().replace(/\s+/g, ' ').trim();
// Letters of any language, digits, spaces and a few separators; control characters and markup never.
const clean = value => (typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f<>{}\[\]\\]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
const validId = value => /^[0-9]{1,9}$/.test(String(value));

async function readers() {
  const admins = (await query("SELECT id, role, is_super_admin, permissions FROM users WHERE (is_admin = 1 OR role = 'admin') AND is_active = 1 AND deleted_at IS NULL")).map(a => ({ ...a, role: 'admin' }));
  return admins.filter(row => {
    let permissions = row.permissions;
    if (typeof permissions === 'string') { try { permissions = JSON.parse(permissions); } catch (_) { permissions = []; } }
    return hasPermission({ ...row, is_super_admin: Number(row.is_super_admin) ? 1 : 0, permissions: Array.isArray(permissions) ? permissions : [] }, 'categories.manage');
  });
}

// ---- The writer (a signed-in person or a visitor) ---------------------------
// One place that keeps a suggestion and tells the administration: used by the form of «لم أجد المهنة المناسبة لي» and by a provider who
// wrote their own profession while signing up (AYK-549). Returns { status: 'invalid' | 'exists' | 'too_many' | 'sent', ... }.
async function record({ userId = null, name, lang = null }) {
  name = clean(name);
  if (name.length < 2 || name.length > 60) return { status: 'invalid' };
  const nameKey = key(name);
  // already in the list (any name the list shows): the person is sent there instead of making a copy
  const known = await queryOne(`SELECT id FROM categories WHERE deleted_at IS NULL AND is_active = 1
    AND (LOWER(TRIM(name_ar)) = ? OR LOWER(TRIM(COALESCE(name_en, ''))) = ?) LIMIT 1`, [nameKey, nameKey]);
  if (known) return { status: 'exists', category_id: known.id };
  if (userId) {
    const mine = await queryOne("SELECT COUNT(*) AS n FROM profession_suggestions WHERE user_id = ? AND status = 'pending'", [userId]);
    if (Number(mine?.n) >= MAX_PENDING_PER_PERSON) return { status: 'too_many' };
    // the same person writing the same name again: kept once
    if (await queryOne("SELECT id FROM profession_suggestions WHERE user_id = ? AND name_key = ? AND status = 'pending'", [userId, nameKey])) return { status: 'sent', name };
  }
  // The same name already waiting (from someone else): this person is still kept, to be told the result, but the administration is not told twice.
  const waiting = await queryOne("SELECT id FROM profession_suggestions WHERE name_key = ? AND status = 'pending' LIMIT 1", [nameKey]);
  const rows = await query('INSERT INTO profession_suggestions (user_id, name, name_key, lang) VALUES (?, ?, ?, ?)', [userId, name, nameKey, (lang || '').slice(0, 8) || null]);
  if (!waiting) {
    const who = userId ? (await queryOne('SELECT full_name FROM users WHERE id = ?', [userId]))?.full_name || 'عضو' : 'زائر';
    await notificationService.broadcast((await readers()).map(row => row.id), {
      type: 'category_suggestion', title: 'إضافة مهنة تنتظر الموافقة', body: `«${name}» — من ${who}`,
      link: '/admin/categories?suggestions=1', data: { suggestion_id: rows.insertId || rows[0]?.id },
    });
  }
  return { status: 'sent', name };
}

const suggest = asyncHandler(async (req, res) => {
  const result = await record({ userId: req.user?.id || null, name: req.body?.name, lang: req.lang });
  if (result.status === 'invalid') return error(res, req.t('profession_invalid'), 400);
  if (result.status === 'exists') return res.status(409).json({ success: false, message: req.t('profession_exists'), data: { category_id: result.category_id } });
  if (result.status === 'too_many') return error(res, req.t('profession_too_many'), 429);
  return created(res, { name: result.name }, req.t('profession_sent'));
});

// ---- The administration -----------------------------------------------------
const adminList = asyncHandler(async (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  // one line for each name, with how many people wrote it
  const rows = await query(`SELECT * FROM (
      SELECT DISTINCT ON (s.name_key) s.id, s.name, s.lang, s.status, s.category_id, s.reject_reason, s.created_at, s.decided_at,
        u.id AS user_id, u.full_name AS user_name, u.role AS user_role, d.full_name AS decided_by_name,
        (SELECT COUNT(*) FROM profession_suggestions x WHERE x.name_key = s.name_key AND x.status = s.status) AS people
      FROM profession_suggestions s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN users d ON d.id = s.decided_by
      WHERE s.status = ? ORDER BY s.name_key, s.created_at, s.id) t ORDER BY created_at DESC, id DESC LIMIT 100`, [status]);
  const [{ n }] = await query("SELECT COUNT(DISTINCT name_key) AS n FROM profession_suggestions WHERE status = 'pending'");
  return success(res, rows.map(r => ({ ...r, people: Number(r.people) })), req.t('success'), 200, { pending: Number(n) });
});

async function tell(row, kind, reason) {
  if (!row.user_id) return;
  const lang = await contentTranslation.readerLang(row.user_id, row.lang || 'ar');
  const body = translate(lang, `profession_${kind}_body`, { name: row.name });
  await notificationService.notifyUser(row.user_id, {
    type: `profession_${kind}`, title: translate(lang, `profession_${kind}_title`), body: reason ? `${body} — ${reason}` : body, link: '/',
  });
}

const approve = asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) return notFound(res);
  const row = await queryOne("SELECT * FROM profession_suggestions WHERE id = ? AND status = 'pending'", [req.params.id]);
  if (!row) return notFound(res);
  // the administration writes the Arabic name (every other language is made from it)
  const input = await validateCatalog('category', { name_ar: clean(req.body?.name_ar) || row.name }, { create: true });
  const duplicate = await queryOne('SELECT id FROM categories WHERE deleted_at IS NULL AND LOWER(TRIM(name_ar)) = ? LIMIT 1', [key(input.name_ar)]);
  if (duplicate) return res.status(409).json({ success: false, message: 'هذه المهنة موجودة بالفعل في القائمة', data: { category_id: duplicate.id } });
  const category = await createFromArabicName({ name_ar: input.name_ar });
  await query("UPDATE profession_suggestions SET status = 'approved', category_id = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?", [category.id, req.user.id, row.id]);
  // the same name waiting from other people is answered the same way
  const others = await query("SELECT * FROM profession_suggestions WHERE name_key = ? AND status = 'pending' AND id <> ?", [row.name_key, row.id]);
  for (const other of others) {
    await query("UPDATE profession_suggestions SET status = 'approved', category_id = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?", [category.id, req.user.id, other.id]);
    await tell(other, 'approved');
  }
  await tell(row, 'approved');
  return success(res, { category }, 'تمت الموافقة وإضافة المهنة');
});

const reject = asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) return notFound(res);
  const row = await queryOne("SELECT * FROM profession_suggestions WHERE id = ? AND status = 'pending'", [req.params.id]);
  if (!row) return notFound(res);
  const reason = clean(req.body?.reason).slice(0, 300) || null;
  const all = await query("SELECT * FROM profession_suggestions WHERE name_key = ? AND status = 'pending'", [row.name_key]);
  for (const one of all) {
    await query("UPDATE profession_suggestions SET status = 'rejected', reject_reason = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?", [reason, req.user.id, one.id]);
    await tell(one, 'rejected', null); // the reason is kept for the administration; the person is not shown free text
  }
  return success(res, null, 'تم الرفض');
});

module.exports = { suggest, record, adminList, approve, reject };
