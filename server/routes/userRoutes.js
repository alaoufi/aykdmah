const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/roleCheck');
const { body } = require('express-validator');
const { validate, sanitizeBody } = require('../middleware/validate');
const { requireMarketplaceBrowse } = require('../middleware/verificationPolicy');
const providersChanged = require('../middleware/providersChanged');

const accountValidators = () => [
  body('full_name').optional().isString().bail().isLength({ min: 2, max: 150 }),
  body('username').optional({ nullable: true, checkFalsy: true }).isString().bail().isLength({ min: 1, max: 60 }).matches(/^[\p{L}\p{N}_.-]+$/u),
  body('email').optional({ nullable: true, checkFalsy: true }).isString().bail().isEmail().normalizeEmail(),
  body('phone').optional({ nullable: true, checkFalsy: true }).isString().bail().isLength({ max: 30 }).matches(/^[+\d\s()-]+$/).customSanitizer(value => value.replace(/[\s()-]/g, '')),
  body('facebook_id').optional({ nullable: true, checkFalsy: true }).isString().bail().isLength({ min: 1, max: 120 }),
  body('password').optional({ checkFalsy: true }).isString().bail().isLength({ min: 4, max: 100 }),
  body('role').optional().isIn(['client', 'provider', 'admin']),
  ...['is_active', 'is_blocked', 'is_verified'].map(field => body(field).optional().custom(value => [true, false, 0, 1].includes(value))),
];
const accountValidation = [sanitizeBody(['full_name', 'username', 'email', 'phone', 'facebook_id']), accountValidators(), validate];

const gate = [authenticate, requireAdmin, requirePermission('users.manage')];
router.param('id', (req, res, next, value) => {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 2147483647) return res.status(400).json({ success: false, message: req.t('invalid_data') });
  next();
});

router.get('/',                ...gate, userController.list);
router.post('/',               ...gate, ...accountValidation, userController.createByAdmin);
router.put('/me/language', authenticate, userController.setLanguage);
router.put('/me', authenticate, userController.updateMe);
// The person's own photo (AYK-161): stored like other uploads, shown publicly once it is their avatar.
router.post('/me/avatar', authenticate, require('../middleware/rateLimiter').uploadLimiter,
  require('../middleware/upload').uploadAvatar.single('file'), userController.uploadAvatar);
// The requester's own directory of providers (AYK-041).
const directory = require('../controllers/directoryController');
const { requireMarketplaceWrite } = require('../middleware/verificationPolicy');
router.get('/me/directory', authenticate, directory.list);
router.get('/me/directory/ids', authenticate, directory.ids);
// Contacts typed in by the person (a name, a number, notes); before the :providerId routes.
router.get('/me/directory/contacts', authenticate, directory.listContacts);
router.post('/me/directory/contacts', authenticate, directory.addContact);
router.put('/me/directory/contacts/:contactId', authenticate, directory.updateContact);
router.delete('/me/directory/contacts/:contactId', authenticate, directory.removeContact);
router.post('/me/directory/:providerId', authenticate, directory.add);
router.delete('/me/directory/:providerId', authenticate, directory.remove);
router.post('/me/directory/:providerId/chat', authenticate, requireMarketplaceWrite, directory.chat);
// Deleting one's own account (AYK-116, Google Play).
router.post('/me/delete', authenticate, require('../controllers/accountDeletionController').deleteMe);
// Members block each other (AYK-084).
const blocks = require('../controllers/userBlockController');
router.post('/me/blocks/:userId', authenticate, blocks.block);
router.delete('/me/blocks/:userId', authenticate, blocks.unblock);
router.put('/me/provider', authenticate, providersChanged, userController.updateProvider);
router.put('/me/role', authenticate, providersChanged, userController.changeRole);
router.get('/:id/details', ...gate, userController.adminDetails); // AYK-549
router.put('/:id/professions', ...gate, providersChanged, userController.setProfessions); // AYK-555
router.get('/:id', optionalAuth, requireMarketplaceBrowse, userController.getOne);
router.put('/:id',             ...gate, ...accountValidation, userController.updateByAdmin);
router.get('/:id/reviews', optionalAuth, requireMarketplaceBrowse, userController.getProviderReviews);
router.post('/:id/block',      ...gate, userController.block);
router.post('/:id/unblock',    ...gate, userController.unblock);
router.post('/:id/hide',       ...gate, userController.hide);
router.post('/:id/show',       ...gate, userController.show);
router.delete('/:id',          ...gate, userController.remove);

module.exports = router;
