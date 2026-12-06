const traffic = require('../services/traffic');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/apiResponse');

// AYK-548: the administration's visitors report.
const report = asyncHandler(async (req, res) => {
  const source = typeof req.query.source === 'string' ? req.query.source.slice(0, 60) : '';
  return success(res, await traffic.report({ days: req.query.days, source }));
});

module.exports = { report };
