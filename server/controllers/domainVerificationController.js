// AYK-532: the domain-ownership token from the admin panel (its own permission: domain.verify).
const domainVerification = require('../services/domainVerification');
const { success, error } = require('../utils/apiResponse');
const asyncHandler = require('../utils/asyncHandler');

const get = asyncHandler(async (req, res) => {
  const token = await domainVerification.get();
  return success(res, { token, tag: token ? domainVerification.tagFor(token) : '', fixed: domainVerification.FIXED_TOKENS });
});

const save = asyncHandler(async (req, res) => {
  let token;
  try { token = await domainVerification.save(req.body?.value, req.user.id); }
  catch (err) { return error(res, err.message === domainVerification.INVALID ? err.message : 'تعذر الحفظ', 400); }
  return success(res, { token, tag: token ? domainVerification.tagFor(token) : '', fixed: domainVerification.FIXED_TOKENS }, token ? 'حُفظ الرمز' : 'حُذف الرمز');
});

module.exports = { get, save };
