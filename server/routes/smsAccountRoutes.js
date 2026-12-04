const express = require('express');
const router = express.Router();
const c = require('../controllers/smsAccountController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

// Only the super administrator may see or change the account that sends the site's SMS.
const superOnly = (req, res, next) => (Number(req.user?.is_super_admin) === 1 ? next() : res.status(403).json({ success: false, message: 'للمدير العام فقط' }));
router.use(authenticate, requireAdmin, superOnly);

router.get('/', c.get);
router.put('/', c.save);
router.delete('/', c.remove);
router.post('/test', c.test);
router.put('/sender', c.sender);
router.post('/test-send', c.testSend);

module.exports = router;
