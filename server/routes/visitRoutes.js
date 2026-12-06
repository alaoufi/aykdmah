// Visitor counter (AYK-244). POST counts this visitor (once a day) and keeps it "online";
// both return the counter only when it is public or the viewer has an admin account.
const express = require('express');
const router = express.Router();
const { optionalAuth } = require('../middleware/auth');
const visitors = require('../services/visitors');
const traffic = require('../services/traffic');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/apiResponse');

async function answer(req, res) {
  if (!await visitors.canSee(req)) return success(res, { visible: false });
  return success(res, { visible: true, ...(await visitors.stats()) });
}

router.post('/', optionalAuth, asyncHandler(async (req, res) => {
  // AYK-350: { entry: true } on opening the site, { entry: false } on the «still here» reports.
  const entry = req.body && typeof req.body.entry === 'boolean' ? req.body.entry : undefined;
  await visitors.recordVisit(req, { entry }).catch(() => {});
  return answer(req, res);
}));
// AYK-548: where visitors come from. One endpoint for the start of a visit, its heartbeat and the sign-up steps; it never
// fails the page and stores no address.
router.post('/track', optionalAuth, asyncHandler(async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = { start: traffic.start, beat: traffic.beat, funnel: traffic.funnel }[body.type];
  if (action) await action(req, body).catch(err => traffic.noteFailure(err));
  return success(res, { ok: true });
}));
router.get('/', optionalAuth, asyncHandler(async (req, res) => answer(req, res)));

module.exports = router;
