const express = require('express');
const router = express.Router();
const c = require('../controllers/categoryController');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { generalLimiter } = require('../middleware/rateLimiter');
const suggestions = require('../controllers/professionSuggestionController');
const { requireAdmin, requirePermission } = require('../middleware/roleCheck');

const adminGate = [authenticate, requireAdmin, requirePermission('categories.manage')];

router.get('/', c.list);
// AYK-547: «لم أجد المهنة المناسبة لي». Before /:id.
router.post('/suggestions', optionalAuth, generalLimiter, suggestions.suggest);
router.get('/suggestions', ...adminGate, suggestions.adminList);
router.post('/suggestions/:id/approve', ...adminGate, suggestions.approve);
router.post('/suggestions/:id/reject', ...adminGate, suggestions.reject);
router.get('/:id', c.getOne);
router.post('/',     ...adminGate, c.create);
router.put('/:id',   ...adminGate, c.update);
router.delete('/:id',...adminGate, c.remove);

module.exports = router;
