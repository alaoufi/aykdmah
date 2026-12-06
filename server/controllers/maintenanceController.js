const maintenance = require('../services/maintenance');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/apiResponse');

// AYK-550: the periodic maintenance, for the administration.
const report = asyncHandler(async (req, res) => success(res, { latest: await maintenance.latest(), history: await maintenance.history() }));
const runNow = asyncHandler(async (req, res) => {
  const result = await maintenance.runOnce({ by: 'admin' });
  return success(res, { latest: await maintenance.latest(), history: await maintenance.history(), id: result?.id });
});

module.exports = { report, runNow };
