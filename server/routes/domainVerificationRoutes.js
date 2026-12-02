const express = require('express');
const router = express.Router();
const c = require('../controllers/domainVerificationController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/roleCheck');

router.use(authenticate, requireAdmin, requirePermission('domain.verify'));
router.get('/', c.get);
router.put('/', c.save);

module.exports = router;
