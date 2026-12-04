// AYK-527: the SMS provider account from the admin panel. Super administrators only; the key never leaves the server.
const smsAccount = require('../services/smsAccount');
const { success, error } = require('../utils/apiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { query } = require('../config/database');

const log = (adminId, action, description) => query(
  "INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, ?, 'sms_account', 1, ?)", [adminId, action, description]).catch(() => {});

const fail = (res, err) => error(res, err.status ? err.message : 'تعذر تنفيذ العملية', err.status || 500);

const get = asyncHandler(async (req, res) => success(res, await smsAccount.status()));

const save = asyncHandler(async (req, res) => {
  try {
    const { config, keyChanged } = await smsAccount.save(req.body || {}, req.user.id);
    // The activity log carries the provider, the address and the sender, never the key (only that it changed).
    await log(req.user.id, 'admin.sms.save', `حفظ حساب الرسائل: ${config.provider}، ${config.api_url}، المرسل ${config.sender || '-'}${keyChanged ? '، تغيّر المفتاح' : ''}`);
    return success(res, await smsAccount.status(), 'تم حفظ الحساب');
  } catch (err) { return fail(res, err); }
});

const remove = asyncHandler(async (req, res) => {
  await smsAccount.remove();
  await log(req.user.id, 'admin.sms.remove', 'الرجوع لإعداد الخادم: حُذف حساب الرسائل من اللوحة');
  return success(res, await smsAccount.status(), 'عاد الإرسال لإعداد الخادم');
});

const test = asyncHandler(async (req, res) => {
  try { await smsAccount.sendTest({ to: req.body?.to, adminId: req.user.id }); return success(res, { sent: true }, 'أُرسلت رسالة التجربة'); }
  catch (err) { return error(res, err.status ? err.message : `فشلت التجربة: ${err.message}`, err.status || 502); }
});

// PUT /admin/sms-account/sender { sender } — only the sender name of what sends now; the key is not touched.
const sender = asyncHandler(async (req, res) => {
  try {
    const out = await smsAccount.setSender(req.body?.sender, req.user.id);
    await log(req.user.id, 'admin.sms.sender', `اسم المرسل: ${out.sender} (${out.provider}، ${out.where === 'panel' ? 'حساب اللوحة' : 'التكاملات'})`);
    return success(res, out, 'حُفظ اسم المرسل');
  } catch (err) { return fail(res, err); }
});

// POST /admin/sms-account/test-send { to, message, sender? } — a test message through what sends now.
const testSend = asyncHandler(async (req, res) => {
  try { return success(res, await smsAccount.sendTestMessage({ ...(req.body || {}), adminId: req.user.id }), 'أُرسلت رسالة التجربة'); }
  catch (err) { return error(res, err.status ? err.message : `فشلت التجربة: ${err.message}`, err.status || 502); }
});

module.exports = { get, save, remove, test, sender, testSend };
