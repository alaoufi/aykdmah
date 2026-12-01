const express = require('express');
const router = express.Router();
const c = require('../controllers/broadcastController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/roleCheck');
const { generalLimiter } = require('../middleware/rateLimiter');

router.use(authenticate, requireAdmin, requirePermission('users.manage'));
router.get('/providers', c.find);
router.post('/preview', c.preview);
router.get('/', c.list);
router.get('/:id', c.get);
router.post('/', generalLimiter, c.send);

module.exports = router;
