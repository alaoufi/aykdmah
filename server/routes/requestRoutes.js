const express = require('express');
const router = express.Router();
// AYK-244: request view counts are shown only when public (admin setting) or to admin accounts.
router.use(require('../services/visitors').viewsFilter);
router.param('id', (req, res, next, value) => {
  if (!/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > 2147483647) return res.status(422).json({ success: false, message: 'invalid_id' });
  next();
});

const { body } = require('express-validator');
const { validate } = require('../middleware/validate');
const c = require('../controllers/requestController');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { uploadRequest } = require('../middleware/upload');
const { uploadLimiter } = require('../middleware/rateLimiter');
const { requireMarketplaceWrite, requireMarketplaceBrowse } = require('../middleware/verificationPolicy');

router.get('/nearby', optionalAuth, requireMarketplaceBrowse, c.getNearby);
router.get('/recent', optionalAuth, requireMarketplaceBrowse, c.getRecent); // AYK-442
router.get('/learned-terms', c.learnedTerms); // AYK-420
router.get('/my', authenticate, c.getMy);
router.get('/previous-clients', authenticate, c.getPreviousClients); // AYK-398
router.post('/', authenticate, requireMarketplaceWrite, uploadLimiter, uploadRequest.array('files', 8), [
  // Short or empty texts are accepted: the model fills a sensible title and description.
  body('title').optional({ checkFalsy: true }).isString().trim().isLength({ max: 200 }),
  body('description').optional({ checkFalsy: true }).isString().trim().isLength({ max: 10000 }),
  body('latitude').optional({ checkFalsy: true }).isFloat({ min: -90, max: 90 }),
  body('longitude').optional({ checkFalsy: true }).isFloat({ min: -180, max: 180 }),
], validate, c.create);
// Contact a provider from the directory: a direct request, not on the board (AYK-041).
router.post('/direct', authenticate, requireMarketplaceWrite, c.direct);
router.get('/:id', optionalAuth, requireMarketplaceBrowse, c.getOne);
router.get('/:id/translation', optionalAuth, requireMarketplaceBrowse, c.getTranslation);
router.get('/:id/reach', authenticate, c.getReach); // AYK-399
router.put('/:id', authenticate, requireMarketplaceWrite, c.update); // AYK-402
router.put('/:id/status', authenticate, c.updateStatus);
router.post('/:id/flow', authenticate, requireMarketplaceWrite, c.flowAnswer);
router.put('/:id/reminders', authenticate, c.setReminders);
router.put('/:id/warranty', authenticate, c.proposeWarranty);
router.post('/:id/warranty/accept', authenticate, c.acceptWarranty);
router.post('/:id/contact', authenticate, requireMarketplaceWrite, c.contact);
router.post('/:id/agree', authenticate, requireMarketplaceWrite, c.agree);
router.delete('/:id', authenticate, c.remove);
router.post('/:id/chat', authenticate, requireMarketplaceWrite, c.startChat);

module.exports = router;
