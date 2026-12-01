// AYK-530: the administration's messages to providers (admin side). Needs the users permission, like «رسائل المستخدمين».
const service = require('../services/broadcastService');
const { success, created, error, notFound } = require('../utils/apiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { query } = require('../config/database');

const fail = (res, err) => error(res, err.status ? err.message : 'تعذر تنفيذ العملية', err.status || 500);
const options = body => ({ audience: body?.audience, category_id: body?.category_id, region_id: body?.region_id, user_ids: body?.user_ids });

const find = asyncHandler(async (req, res) => success(res, await service.searchProviders(req.query.q)));
const preview = asyncHandler(async (req, res) => success(res, { count: await service.preview(options(req.body)) }));
const list = asyncHandler(async (req, res) => success(res, await service.list()));
const get = asyncHandler(async (req, res) => {
  const row = await service.detail(req.params.id);
  return row ? success(res, row) : notFound(res);
});
const send = asyncHandler(async (req, res) => {
  try {
    const out = await service.send({ ...req.body, ...options(req.body), replies_allowed: Boolean(req.body?.replies_allowed), adminId: req.user.id });
    await query("INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, 'admin.broadcast.send', 'broadcast', ?, ?)",
      [req.user.id, out.id, `رسالة للإدارة إلى ${out.recipients} مقدم خدمة (${req.body?.audience})`]).catch(() => {});
    return created(res, out, `أُرسلت الرسالة إلى ${out.recipients} مقدم خدمة`);
  } catch (err) { return fail(res, err); }
});

module.exports = { find, preview, list, get, send };
