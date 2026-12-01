// AYK-523 (the owner: show the SMS balance and warn before it runs out): after verification SMS are sent, the remaining balance of the
// active gateway is read at most once every 6 hours by each server copy (only for gateways that can tell it: Taqnyat). If it is under
// the limit set in the settings (sms_low_balance_threshold, default 20), every super administrator gets one notice a day, so codes do not
// stop arriving without anyone knowing.
const { query } = require('../config/database');
const integrations = require('./integrations');
const notificationService = require('./notificationService');
const Setting = require('../models/Setting');
const logger = require('../utils/logger');

const EVERY_MS = 6 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 20;
let lastCheck = 0;

async function limit() {
  const value = Number(await Setting.get('sms_low_balance_threshold').catch(() => null));
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_LIMIT;
}

// `now`, `ask` and `resolve` are replaceable so that a test needs no clock and no network.
async function checkAfterSend({ now = Date.now(), ask = null, force = false, resolve = integrations.resolveActive } = {}) {
  if (!force && now - lastCheck < EVERY_MS) return null;
  lastCheck = now;
  try {
    const { adapter, integration } = await resolve('sms');
    if (!adapter?.balance || !integration) return null;
    const result = ask ? await ask() : await adapter.balance({ credentials: integration.credentials || {}, config: integration.config || {} });
    if (!result?.supported) return null;
    const under = await limit();
    if (result.balance >= under) return { ...result, low: false };
    const admins = await query('SELECT id FROM users WHERE is_super_admin = 1 AND is_active = 1').catch(() => []);
    for (const row of admins) {
      const told = await query("SELECT 1 FROM notifications WHERE user_id = ? AND type = 'sms_low_balance' AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 day' LIMIT 1", [row.id]).catch(() => [{}]);
      if (told.length) continue;
      await notificationService.notifyUser(row.id, {
        type: 'sms_low_balance',
        title: 'رصيد الرسائل النصية منخفض',
        body: `المتبقي ${result.balance} ${result.currency || ''} وحد التنبيه ${under}. اشحن الرصيد حتى لا تتوقف رموز التحقق.`,
        link: '/admin/integrations',
      });
    }
    return { ...result, low: true };
  } catch (err) {
    logger.warn('SMS balance check failed:', err.message);
    return null;
  }
}

module.exports = { checkAfterSend };
