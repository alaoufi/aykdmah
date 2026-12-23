const rateLimit = require('express-rate-limit');
const crypto = require('crypto');

class AuthRateLimitStore {
  constructor(namespace) { this.namespace = namespace; this.localKeys = false; }
  init(options) { this.windowMs = options.windowMs; }
  hash(key) { return crypto.createHash('sha256').update(`${this.namespace}:${key}`).digest('hex'); }
  async increment(key) {
    const { queryOne, query } = require('../config/database');
    const row = await queryOne(`INSERT INTO auth_rate_limits (key, total_hits, reset_at)
      VALUES (?, 1, CURRENT_TIMESTAMP + (?::int * INTERVAL '1 millisecond'))
      ON CONFLICT (key) DO UPDATE SET
        total_hits = CASE WHEN auth_rate_limits.reset_at <= CURRENT_TIMESTAMP THEN 1 ELSE auth_rate_limits.total_hits + 1 END,
        reset_at = CASE WHEN auth_rate_limits.reset_at <= CURRENT_TIMESTAMP THEN EXCLUDED.reset_at ELSE auth_rate_limits.reset_at END
      RETURNING total_hits, reset_at`, [this.hash(key), this.windowMs]);
    if (crypto.randomInt(100) === 0) {
      await query('DELETE FROM auth_rate_limits WHERE key IN (SELECT key FROM auth_rate_limits WHERE reset_at < CURRENT_TIMESTAMP LIMIT 1000)');
    }
    return { totalHits: Number(row.total_hits), resetTime: new Date(row.reset_at) };
  }
  async decrement(key) {
    await require('../config/database').query('UPDATE auth_rate_limits SET total_hits = GREATEST(0, total_hits - 1) WHERE key = ?', [this.hash(key)]);
  }
  async resetKey(key) {
    await require('../config/database').query('DELETE FROM auth_rate_limits WHERE key = ?', [this.hash(key)]);
  }
}

// AYK-242: the first refused request of each block is recorded for the admin security report
// (once per address and window, not on every refused request).
function blockedHandler(name) {
  return (req, res, next, options) => {
    if (req.rateLimit && req.rateLimit.current === req.rateLimit.limit + 1) {
      require('../utils/securityLog').logSecurityEvent(req, 'rate_limited', { description: name }).catch(() => {});
    }
    res.status(options.statusCode).json(options.message);
  };
}

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Polling uses several authenticated reads per refresh on serverless hosts.
  // Per visitor IP behind Caddy. A normal session (pages, chat, realtime
  // fallbacks) stays well below this; floods are still cut off.
  max: Number(process.env.API_RATE_LIMIT) || 3000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'تجاوزت الحد المسموح من الطلبات. حاول لاحقاً.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  store: new AuthRateLimitStore('auth-ip'),
  handler: blockedHandler('auth'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'محاولات كثيرة. حاول لاحقاً.' },
});

const accountAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  store: new AuthRateLimitStore('auth-account'),
  handler: blockedHandler('account'),
  keyGenerator: req => String(req.body?.identifier || req.body?.email || '').trim().toLowerCase().replace(/[\s()-]/g, '').slice(0, 200),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'محاولات كثيرة. حاول لاحقاً.' },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.UPLOAD_RATE_LIMIT) || 30,
  store: new AuthRateLimitStore('upload-ip'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'تجاوزت حد رفع الملفات. حاول لاحقاً.' },
});

// AYK-252: a text message carries no file, yet every one cost a database write in the upload
// limiter above. Text messages are counted in memory (same allowance); a message with files still
// goes through the shared upload limiter.
const textMessageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.UPLOAD_RATE_LIMIT) || 30,
  // One server copy counts in memory. With several copies (APP_WORKERS) each would count alone and
  // the allowance would multiply (the simulator caught 55 of 60 passing with 3 copies), so they
  // share the database counter.
  ...(require('cluster').isWorker ? { store: new AuthRateLimitStore('chat-text-ip') } : {}),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'chat_rate_limited' }, // AYK-564: a key, translated for the reader on the way out
});
const chatSendLimiter = (req, res, next) => (req.is('multipart/form-data') ? uploadLimiter : textMessageLimiter)(req, res, next);

// AYK-240: SMS codes cost money. Besides the per-number resend wait and daily cap, one address
// may ask for at most 10 codes an hour (to any numbers), which stops SMS pumping.
const smsLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.SMS_RATE_LIMIT) || 10,
  store: new AuthRateLimitStore('sms-ip'),
  handler: blockedHandler('sms'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'محاولات كثيرة. حاول لاحقاً.' },
});

module.exports = { generalLimiter, authLimiter, accountAuthLimiter, uploadLimiter, chatSendLimiter, smsLimiter, AuthRateLimitStore };
