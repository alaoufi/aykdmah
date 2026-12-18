// AYK-568 (the owner: «نعم» to re-compressing the profile photos already saved, docs/SPEED_REVIEW.md): photos uploaded
// before AYK-567 are kept at their full size (up to 3.5 MB) and shown at 40×40, so the home page downloaded 3.1 MB of
// them. The server has no image library (adding one is a new dependency), so the administrator's browser does the work:
// it lists the large photos here, draws each one at 400×400, and sends the smaller copy back. The old file is not
// deleted: the account simply points to the new one (the old one stays in storage, so nothing can be lost).
const { query, queryOne } = require('../config/database');
const { success, error, notFound } = require('../utils/apiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { withUploadedFiles } = require('../utils/uploadPersistence');

const LARGE = 200 * 1024; // a 400×400 JPEG is about 30–80 KB; anything over this is worth making smaller

// GET /api/admin/avatars/large — accounts whose photo is a stored upload over 200 KB, largest first.
const listLarge = asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT u.id AS user_id, u.full_name, u.avatar, m.size, m.mime
       FROM users u JOIN uploaded_media m ON u.avatar = '/api/media/' || m.id::text
      WHERE u.deleted_at IS NULL AND m.size > ? ORDER BY m.size DESC LIMIT 500`, [LARGE]);
  const total = await queryOne(
    `SELECT COUNT(*) AS n, COALESCE(SUM(m.size), 0) AS bytes FROM users u JOIN uploaded_media m ON u.avatar = '/api/media/' || m.id::text
      WHERE u.deleted_at IS NULL AND m.size > ?`, [LARGE]);
  return success(res, { rows, count: Number(total?.n) || 0, bytes: Number(total?.bytes) || 0, threshold: LARGE });
});

// POST /api/admin/avatars/:userId — the smaller copy of that account's current photo (one image file, as /users/me/avatar).
// `expected` is the photo the browser started from: if the member changed it meanwhile, nothing is replaced.
const replace = asyncHandler(async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1 || !req.file) return error(res, req.t('invalid_data'), 400);
  const user = await queryOne('SELECT id, avatar FROM users WHERE id = ? AND deleted_at IS NULL', [userId]);
  if (!user) return notFound(res);
  const expected = typeof req.body?.expected === 'string' ? req.body.expected : '';
  if (!expected || user.avatar !== expected) return error(res, 'تغيّرت صورة هذا الحساب بعد بدء الضغط، فلم تُستبدل.', 409);
  if (req.file.size >= LARGE) return error(res, 'النسخة الجديدة ليست أصغر بما يكفي، فلم تُستبدل.', 422);
  const avatar = await withUploadedFiles([req.file], { ownerId: userId, scope: 'avatars', scopeId: userId }, async ([file]) => {
    // only if the photo is still the one the browser started from (a member may change it at the same moment)
    const changed = await query('UPDATE users SET avatar = ? WHERE id = ? AND avatar = ?', [file.file_url, userId, expected]);
    if (!changed.affectedRows) throw Object.assign(new Error('avatar changed'), { status: 409 });
    return file.file_url;
  });
  try {
    await query(`INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description, ip_address)
      VALUES (?, 'avatar_shrink', 'user', ?, ?, ?)`, [req.user.id, userId, `${expected} → ${avatar} (${req.file.size} bytes)`.slice(0, 250), req.ip || null]);
  } catch (_) { /* the log never blocks the change */ }
  return success(res, { user_id: userId, avatar, previous: expected, size: req.file.size }, req.t('updated'));
});

module.exports = { listLarge, replace, LARGE };
