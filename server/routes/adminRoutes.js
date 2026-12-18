const express = require('express');
const router = express.Router();
const c = require('../controllers/adminController');
const uiText = require('../controllers/uiTextController');
const adC = require('../controllers/adController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/roleCheck');
const { uploadAd } = require('../middleware/upload');
const { uploadLimiter } = require('../middleware/rateLimiter');

router.use(authenticate, requireAdmin);
router.use((req, res, next) => {
  for (const key of ['page', 'limit']) {
    if (req.query[key] !== undefined && (typeof req.query[key] !== 'string' || !/^\d+$/.test(req.query[key]) || Number(req.query[key]) < 1 || Number(req.query[key]) > (key === 'limit' ? 100 : 100000))) return res.status(400).json({ success: false, message: req.t('invalid_data') });
  }
  if (req.query.search !== undefined && (typeof req.query.search !== 'string' || req.query.search.length > 200)) return res.status(400).json({ success: false, message: req.t('invalid_data') });
  next();
});
router.param('id', (req, res, next, value) => {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 2147483647) return res.status(400).json({ success: false, message: req.t('invalid_data') });
  next();
});

// Each route now also asks for a specific permission. Super admins
// pass straight through (requirePermission no-ops when is_super_admin
// is true). See server/config/permissions.js for the full list.
router.get('/dashboard', requirePermission('dashboard.view'), c.dashboard);
router.get('/marketing', requirePermission('dashboard.view'), c.marketing);
// AYK-550: the periodic maintenance (its report, and «افحص الآن»).
router.get('/maintenance', requirePermission('activity_logs.view'), require('../controllers/maintenanceController').report);
router.post('/maintenance/run', requirePermission('activity_logs.view'), require('../controllers/maintenanceController').runNow);
// AYK-548: where visitors come from and where.
router.get('/traffic', requirePermission('dashboard.view'), require('../controllers/trafficController').report);

// Requests
router.get('/requests',                 requirePermission('requests.manage'), c.listAllRequests);
router.put('/requests/:id',             requirePermission('requests.manage'), c.updateRequest);
router.post('/requests/:id/assign',     requirePermission('requests.manage'), c.assignRequest);
router.put('/requests/:id/cancel',      requirePermission('requests.manage'), c.cancelRequest);
router.delete('/requests/:id',          requirePermission('requests.manage'), c.deleteRequest);
router.put('/requests/:id/hide',        requirePermission('requests.manage'), c.hideRequest);
// Service providers (AYK-361)
router.get('/providers',                requirePermission('users.manage'), c.listProvidersAdmin);
router.put('/providers/:id/hide',       requirePermission('users.manage'), c.hideProvider);

// Settings
router.get('/settings', requirePermission('settings.manage'), c.getSettings);
// AYK-410: the menu's own order — read by every administrator's menu, changed with the settings right.
// AYK-420: words the site learned from its people's requests.
router.get('/dialect-terms', requirePermission('services.manage'), require('../controllers/dialectController').list);
router.put('/dialect-terms/:term', requirePermission('services.manage'), require('../controllers/dialectController').flag);
router.get('/menu-layout', require('../controllers/menuLayoutController').get);
router.put('/menu-layout', requirePermission('settings.manage'), require('../controllers/menuLayoutController').save);
router.put('/settings', requirePermission('settings.manage'), c.updateSettings);

// Interface texts (AYK-210)
router.get('/texts', requirePermission('texts.manage'), uiText.listTexts);
router.put('/texts', requirePermission('texts.manage'), uiText.saveText);
router.post('/texts/reset', requirePermission('texts.manage'), uiText.resetText);
router.get('/texts/server', requirePermission('texts.manage'), uiText.serverDefaults);
router.get('/texts/hidden', requirePermission('texts.manage'), uiText.listHidden);
router.put('/texts/hidden', requirePermission('texts.manage'), uiText.setHidden);

// Verifications
router.get('/verifications',                  requirePermission('verifications.review'), c.listVerifications);
router.post('/verifications/:id/review',      requirePermission('verifications.review'), c.reviewVerification);

// Ads — admin moderation (request workflow + direct CRUD)
router.get('/ads',               requirePermission('ads.manage'), adC.adminList);
router.post('/ads',              requirePermission('ads.manage'), c.createAd);
router.put('/ads/:id',           requirePermission('ads.manage'), c.updateAd);
router.delete('/ads/:id',        requirePermission('ads.manage'), c.deleteAd);
router.post('/ads/upload',       requirePermission('ads.manage'), uploadLimiter, uploadAd.single('file'), c.uploadAdMedia);
router.post('/ads/:id/approve',  requirePermission('ads.manage'), adC.adminApprove);
router.post('/ads/:id/reject',   requirePermission('ads.manage'), adC.adminReject);
router.post('/ads/:id/activate', requirePermission('ads.manage'), adC.adminActivate);
router.post('/ads/:id/pause',    requirePermission('ads.manage'), adC.adminPause);
router.post('/ads/:id/resume',   requirePermission('ads.manage'), adC.adminResume);
router.post('/ads/:id/cancel',   requirePermission('ads.manage'), adC.adminCancel); // AYK-403
// AYK-409: campaigns and reports.
const campC = require('../controllers/adCampaignController');
router.get('/ad-campaigns',        requirePermission('ads.manage'), campC.list);
router.post('/ad-campaigns',       requirePermission('ads.manage'), campC.create);
router.put('/ad-campaigns/:id',    requirePermission('ads.manage'), campC.update);
router.delete('/ad-campaigns/:id', requirePermission('ads.manage'), campC.remove);
router.get('/ad-reports',          requirePermission('ads.manage'), campC.report);
router.get('/ad-reports.csv',      requirePermission('ads.manage'), campC.reportCsv);
router.get('/ads/:id/stats',     requirePermission('ads.manage'), adC.adminStats);
// Fee waiver and messages to the advertiser (AYK-153).
router.post('/ads/:id/waive',    requirePermission('ads.manage'), adC.adminWaive);
router.post('/ads/:id/reactivate', requirePermission('ads.manage'), adC.adminReactivate);
router.post('/ads/:id/message',  requirePermission('ads.manage'), adC.adminMessage);
// Fees by covered region, and the duration and views limits (AYK-153).
router.get('/ads-fees',          requirePermission('ads.manage'), adC.adminGetFees);
router.put('/ads-fees',          requirePermission('ads.manage'), adC.adminSaveFees);

// Per-placement pricing table + live diagnostic
router.get('/ads-pricing',      requirePermission('ads.manage'), adC.adminListPricing);
router.put('/ads-pricing',      requirePermission('ads.manage'), adC.adminBulkUpsertPricing);
router.get('/ads-preview-live', requirePermission('ads.manage'), adC.adminPreviewLive);
router.get('/ads/:id/diagnose', requirePermission('ads.manage'), adC.adminDiagnose);

// Messages to the administration (AYK-046).
const support = require('../controllers/supportController');
router.get('/support', requirePermission('users.manage'), support.adminList);
// AYK-437: the support WhatsApp taps, before /support/:id.
router.get('/support/whatsapp', requirePermission('users.manage'), support.adminWhatsAppList);
router.put('/support/whatsapp/:id', requirePermission('users.manage'), support.adminWhatsAppHandled);
router.get('/support/unread', requirePermission('users.manage'), support.adminUnread);
router.get('/support/:id', requirePermission('users.manage'), support.adminGet);
router.post('/support/:id/messages', requirePermission('users.manage'), support.adminReply);
router.put('/support/:id/status', requirePermission('users.manage'), support.adminStatus);

// Where monthly subscriptions apply, by area and profession (AYK-042).
const rules = require('../controllers/subscriptionRulesController');
router.get('/subscription-rules', requirePermission('plans.manage'), rules.list);
router.put('/subscription-rules/enabled', requirePermission('plans.manage'), rules.setEnabled);
router.post('/subscription-rules', requirePermission('plans.manage'), rules.create);
router.put('/subscription-rules/:id', requirePermission('plans.manage'), rules.update);
router.delete('/subscription-rules/:id', requirePermission('plans.manage'), rules.remove);

// Subscription plans
router.get('/plans',          requirePermission('plans.manage'), c.listPlans);
router.post('/plans',         requirePermission('plans.manage'), c.createPlan);
router.put('/plans/:id',      requirePermission('plans.manage'), c.updatePlan);
router.delete('/plans/:id',   requirePermission('plans.manage'), c.deletePlan);

// Reviews moderation
router.get('/reviews',              requirePermission('reviews.manage'), c.listReviewsAdmin);
router.put('/reviews/:id/hide',     requirePermission('reviews.manage'), c.hideReview);
router.put('/reviews/:id/show',     requirePermission('reviews.manage'), c.showReview);
router.delete('/reviews/:id',       requirePermission('reviews.manage'), c.removeReview);

router.get('/activity-logs', requirePermission('activity_logs.view'), c.activityLogs);
router.get('/security-report', requirePermission('activity_logs.view'), c.securityReport);
// Reports (AYK-271): the backups report; downloading one is for the main administrator only.
const reports = require('../controllers/reportsController');
router.get('/reports/backups', requirePermission('activity_logs.view'), reports.backups);
router.post('/reports/backups/link', requirePermission('activity_logs.view'), reports.backupLink);
router.post('/reports/backups/run', requirePermission('activity_logs.view'), reports.backupRun);

// System maintenance — sensitive
router.post('/system/migrate', requirePermission('settings.manage'), c.applyMigrations);

// Conversation archives — same permission as reading live convos
router.get('/archives',                        requirePermission('conversations.read'), c.listArchives);
router.post('/archives/conversations/:id',     requirePermission('conversations.read'), c.archiveConversation);
router.get('/archives/:id',                    requirePermission('conversations.read'), c.getArchive);
router.post('/archives/purge',                 requirePermission('conversations.read'), c.purgeArchives);
router.put('/archives/:id/restore',            requirePermission('conversations.read'), c.restoreArchive);
router.delete('/archives/:id',                 requirePermission('conversations.read'), c.deleteArchive);

// Live conversation + location monitor (every drill-in is audit-logged)
router.get('/conversations',     requirePermission('conversations.read'), c.listConversationsAdmin);
router.get('/conversations/:id', requirePermission('conversations.read'), c.getConversationAdmin);
router.get('/live-locations',    requirePermission('conversations.read'), c.liveLocationsAdmin);

// Permission registry + admin permission editor (only the super admin
// or anyone with admins.manage can touch this).
router.get('/permissions',       requirePermission('admins.manage'), c.listPermissionRegistry);
router.get('/users/:id/permissions', requirePermission('admins.manage'), c.getUserPermissions);
router.put('/users/:id/permissions', requirePermission('admins.manage'), c.updateUserPermissions);
// AYK-357: special numbers (11, 22 … 999), given by the administration.
router.get('/special-numbers', requirePermission('users.manage'), c.specialNumbers);
router.put('/users/:id/number', requirePermission('users.manage'), c.assignSpecialNumber);
// AYK-568: the profile photos saved before AYK-567, made smaller by the administrator's browser (the old file is kept).
router.get('/avatars/large', requirePermission('users.manage'), require('../controllers/avatarShrinkController').listLarge);
router.post('/avatars/:userId', requirePermission('users.manage'), uploadLimiter, require('../middleware/upload').uploadAvatar.single('file'), require('../controllers/avatarShrinkController').replace);

module.exports = router;
