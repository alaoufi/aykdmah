const express = require('express');
const router = express.Router();

const Setting = require('../models/Setting');
const env = require('../config/env');

// Database installation and recovery run through the deployment CLI only.
router.use('/setup', (req, res) => res.status(404).json({ success: false, message: 'Not found' }));
router.use('/media', require('./mediaRoutes'));
// A page that broke in a browser reports itself here (AYK-044). It is kept in the
// activity log ("client.error"), so the administration can review errors later.
// AYK-580: its own small allowance (30 per quarter hour per address), so it cannot be used to fill the log.
router.post('/client-errors', (m => m.rateLimit || m)(require('express-rate-limit'))({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, handler: (req, res) => res.status(204).end() }), require('../middleware/auth').optionalAuth, async (req, res) => {
  const text = (value, max) => String(value == null ? '' : value).replace(/\u0000/g, '').slice(0, max);
  const entry = { code: text(req.body?.code, 12), message: text(req.body?.message, 300), path: text(req.body?.path, 200),
    version: text(req.body?.version, 80), stack: text(req.body?.stack, 1500) };
  require('../utils/logger').warn('[client error]', JSON.stringify(entry));
  try {
    await require('../config/database').query(`INSERT INTO activity_logs (user_id, action, entity_type, description, ip_address, user_agent, metadata)
      VALUES (?, 'client.error', 'page', ?, ?, ?, ?::jsonb)`,
    [req.user?.id || null, `${entry.code} ${entry.path} — ${entry.message}`.slice(0, 600), String(req.ip || '').slice(0, 64),
      String(req.headers['user-agent'] || '').slice(0, 255), JSON.stringify(entry)]);
  } catch (_) { /* the report must never fail the page */ }
  res.status(204).end();
});

// A signed-in device's system and capabilities (AYK-062): one row per user and device, refreshed.
router.post('/client-devices', require('../middleware/rateLimiter').generalLimiter, require('../middleware/auth').authenticate, async (req, res) => {
  const b = req.body || {};
  const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().replace(/[^\w .:/-]/g, '').slice(0, max) : null);
  const flag = value => (value === true || value === 1 || value === '1' ? 1 : 0);
  const key = text(b.device_key, 64);
  if (!key) return res.status(400).end();
  try {
    await require('../config/database').query(`INSERT INTO device_reports (user_id, device_key, os, os_version, browser, browser_version,
        standalone, push_permission, push_subscribed, push_host, mic_permission, camera_permission, webrtc, network_type, app_version, user_agent, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id, device_key) DO UPDATE SET os = EXCLUDED.os, os_version = EXCLUDED.os_version, browser = EXCLUDED.browser,
        browser_version = EXCLUDED.browser_version, standalone = EXCLUDED.standalone, push_permission = EXCLUDED.push_permission,
        push_subscribed = EXCLUDED.push_subscribed, push_host = EXCLUDED.push_host, mic_permission = EXCLUDED.mic_permission,
        camera_permission = EXCLUDED.camera_permission, webrtc = EXCLUDED.webrtc, network_type = EXCLUDED.network_type,
        app_version = EXCLUDED.app_version, user_agent = EXCLUDED.user_agent, updated_at = CURRENT_TIMESTAMP`,
    [req.user.id, key, text(b.os, 30), text(b.os_version, 20), text(b.browser, 30), text(b.browser_version, 20), flag(b.standalone),
      text(b.push_permission, 20), flag(b.push_subscribed), text(b.push_host, 80), text(b.mic_permission, 20), text(b.camera_permission, 20),
      flag(b.webrtc), text(b.network_type, 20), String(b.app_version || '').slice(0, 40) || null, String(req.headers['user-agent'] || '').slice(0, 255)]);
  } catch (_) { /* the report must never fail the page */ }
  return res.status(204).end();
});

router.use('/auth', require('./authRoutes'));
router.use('/users', require('./userRoutes'));
router.get('/providers/area-stats', require('../middleware/auth').optionalAuth,
  require('../middleware/verificationPolicy').requireMarketplaceBrowse,
  require('../controllers/providerMapController').areaStats);
router.get('/providers/my-market', require('../middleware/auth').authenticate,
  require('../controllers/providerMapController').myMarket);
router.get('/providers/matching', require('../middleware/auth').optionalAuth,
  require('../middleware/verificationPolicy').requireMarketplaceBrowse,
  require('../controllers/providerMapController').matching);
router.get('/providers/nearby', require('../middleware/auth').optionalAuth,
  require('../middleware/verificationPolicy').requireMarketplaceBrowse,
  require('../controllers/providerMapController').nearby);
router.use('/countries', require('./countryRoutes'));

// Reverse geocoding for the register form's GPS auto-fill.
router.get('/geo/reverse', require('../controllers/geoController').reverse);
// Forward address search; a tighter limit protects the shared Nominatim quota.
router.get('/geo/search', require('express-rate-limit')({
  windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'تجاوزت الحد المسموح من عمليات البحث. حاول بعد دقيقة.' },
}), require('../controllers/geoController').search);

router.use('/categories', require('./categoryRoutes'));
router.use('/services', require('./serviceRoutes'));
router.use('/regions', require('./regionRoutes'));
router.use('/governorates', require('./governorateRoutes'));
router.use('/cities', require('./cityRoutes'));
router.use('/districts', require('./districtRoutes'));
router.use('/requests', require('./requestRoutes'));
router.use('/offers', require('./offerRoutes'));
router.use('/chat', require('./chatRoutes'));
router.use('/calls', require('./callRoutes').router);
router.use('/wallet', require('./walletRoutes'));
router.use('/reviews', require('./reviewRoutes'));
router.use('/notifications', require('./notificationRoutes'));
router.use('/push', require('./pushRoutes'));
router.use('/subscriptions', require('./subscriptionRoutes'));
router.use('/payments', require('./paymentRoutes'));
router.use('/support', require('./supportRoutes'));
router.use('/visits', require('./visitRoutes')); // AYK-244: visitor counter
// A backup download link opened by the browser (AYK-271): checked by its own signed token.
router.get('/report-files/backup', require('../controllers/reportsController').backupFile);
// AYK-272: the waiting room's counts (administrators; also read by the simulator). Never waits.
router.get('/health/queue', require('../middleware/auth').authenticate, require('../middleware/roleCheck').requireAdmin,
  (req, res) => res.json({ success: true, data: require('../middleware/admissionQueue').admissionStats() }));
router.use('/admin', require('./adminRoutes'));
router.use('/admin/integrations', require('./integrationRoutes'));
router.use('/admin/sms-account', require('./smsAccountRoutes'));
router.use('/admin/broadcasts', require('./broadcastRoutes'));
router.use('/admin/domain-verification', require('./domainVerificationRoutes'));
router.use('/disputes', require('./disputeRoutes'));
router.use('/tracking', require('./trackingRoutes'));
router.use('/verify', require('./verificationRoutes'));
router.use('/badges', require('./badgeRoutes'));
router.use('/ads',    require('./adRoutes'));

// Public ad media streaming — admin uploads to /admin/ads/upload
// (which stores bytes in ad_media), then ads reference the file
// here. Lives at the top level so visitors can fetch without auth.
router.get('/ads/media/:id', async (req, res, next) => {
  try {
    const AdMedia = require('../models/AdMedia');
    const file = await AdMedia.findById(Number(req.params.id));
    if (!file) return res.status(404).end();
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', file.size);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(file.data);
  } catch (err) { next(err); }
});

// The Android app's own texts (AYK-310), so they follow the site without a store release.
router.get('/app-texts', (req, res) => {
  const { appTexts } = require('../utils/i18n');
  const lang = String(req.query.lang || '').toLowerCase().split(/[-_]/)[0];
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ success: true, data: appTexts(lang === 'in' ? 'id' : lang === 'tl' ? 'fil' : lang) });
});

router.get('/health', (req, res) => {
  res.json({ ok: true, ts: Date.now(), env: env.NODE_ENV });
});

// Public liveness probes do not reveal database configuration or server errors.
router.get('/health/db', async (req, res) => {
  try {
    await require('../config/database').query('SELECT 1');
    res.json({ ok: true });
  } catch (_) {
    res.status(503).json({ ok: false });
  }
});

// Interface texts edited by the owner (AYK-210), merged over the built-in texts by the client.
router.get('/texts/:lang', require('../controllers/uiTextController').publicTexts);

router.get('/settings/public', async (req, res, next) => {
  try {
    const settings = await Setting.getPublic();
    res.json({ success: true, data: settings });
  } catch (err) { next(err); }
});

// Public platform stats — bottom-of-homepage counters. Cached in
// memory for 60s so a viral homepage hit doesn't translate into N
// COUNT(*) round-trips. Each counter is independently safeCounted so
// a missing table (eg. after a wipe) returns 0 instead of breaking
// the whole response.
let _statsCache = null;
let _statsCacheAt = 0;
const STATS_TTL_MS = 60 * 1000;

router.get('/stats/public', async (req, res, next) => {
  try {
    if (_statsCache && Date.now() - _statsCacheAt < STATS_TTL_MS) {
      return res.json({ success: true, data: _statsCache, cached: true });
    }
    const { query } = require('../config/database');
    const safe = async (sql) => {
      try { const [r] = await query(sql); return Number(r?.v || 0); } catch (_) { return 0; }
    };
    const [
      providers, clients, requests, completed, cities, countries,
      reviews, ratingAvg, conversations24, messages24, providersOnline,
      offers, urgent,
    ] = await Promise.all([
      safe("SELECT COUNT(*) v FROM users WHERE role='provider' AND is_active=1 AND deleted_at IS NULL AND hidden_at IS NULL"),
      safe("SELECT COUNT(*) v FROM users WHERE role='client'   AND is_active=1 AND deleted_at IS NULL AND hidden_at IS NULL"),
      safe("SELECT COUNT(*) v FROM requests WHERE deleted_at IS NULL AND hidden_at IS NULL AND direct_provider_id IS NULL AND client_id IN (SELECT id FROM users WHERE deleted_at IS NULL AND is_active = 1 AND is_blocked = 0 AND hidden_at IS NULL)"),
      safe("SELECT COUNT(*) v FROM requests WHERE status='completed' AND deleted_at IS NULL AND hidden_at IS NULL"),
      safe("SELECT COUNT(*) v FROM cities WHERE is_active=1"),
      safe("SELECT COUNT(*) v FROM countries WHERE is_active=1"),
      safe("SELECT COUNT(*) v FROM reviews"),
      safe("SELECT ROUND(AVG(rating)*10)/10 v FROM reviews WHERE rating > 0"),
      safe("SELECT COUNT(*) v FROM conversations WHERE last_message_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)"),
      safe("SELECT COUNT(*) v FROM messages WHERE created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR) AND deleted_at IS NULL"),
      safe("SELECT COUNT(*) v FROM users WHERE role='provider' AND is_online=1 AND deleted_at IS NULL AND hidden_at IS NULL"),
      safe("SELECT COUNT(*) v FROM offers"),
      safe("SELECT COUNT(*) v FROM requests WHERE is_urgent=1 AND status = 'open' AND deleted_at IS NULL AND hidden_at IS NULL AND direct_provider_id IS NULL"),
    ]);
    _statsCache = {
      providers, clients, requests, completed,
      cities, countries, reviews,
      rating_avg: ratingAvg,
      conversations_24h: conversations24,
      messages_24h: messages24,
      providers_online: providersOnline,
      offers, urgent_open: urgent,
      generated_at: Date.now(),
    };
    _statsCacheAt = Date.now();
    res.json({ success: true, data: _statsCache, cached: false });
  } catch (err) { next(err); }
});

module.exports = router;
