// AYK-528 (the owner: a link-test indicator with the SMS provider, a notice to the administration when it stops, and a table of the
// outages and their length to hold the provider to account). Two eyes watch the link:
//   * every real SMS the site sends reports its result (recordSend), and
//   * every five minutes a free probe asks the provider: Taqnyat's balance call (it proves the address and the key), or, for the others,
//     whether the provider's host answers over https (reachability only; no SMS is spent).
// Two failures in a row open an outage and tell the administrators; the first success after it closes the outage and tells them how long it lasted.
const dns = require('node:dns').promises;
const { query, queryOne } = require('../config/database');
const notificationService = require('./notificationService');
const { isPublicAddress } = require('../utils/integrationHttp');
const logger = require('../utils/logger');

const EVERY_MS = 5 * 60 * 1000;
const FAILS_TO_OPEN = 2;
const PROBE_HOSTS = { twilio: 'api.twilio.com', unifonic: 'el.cloud.unifonic.com', taqnyat: 'api.taqnyat.sa', '4jawaly': 'api-sms.4jawaly.com' };

const duration = seconds => {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return [d && `${d} يوم`, h && `${h} ساعة`, (m || (!d && !h)) && `${m} دقيقة`].filter(Boolean).join(' و');
};

// Does the provider's host answer? Any HTTP answer below 500 means the link is up; a timeout, a refused connection, a private address or a 5xx is down.
async function reach(host) {
  const addresses = await dns.lookup(host, { all: true });
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error('مضيف المزوّد غير متاح');
  const response = await fetch(`https://${host}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (response.status >= 500) throw new Error(`المزوّد رد برمز ${response.status}`);
  return { ok: true };
}

// One probe of whatever sends the site's SMS now. Returns { ok, provider, error?, skipped? }.
async function probe() {
  const { resolveActive } = require('./integrations');
  const { adapter, integration } = await resolveActive('sms').catch(() => ({}));
  if (!adapter || !integration) return { skipped: true, reason: 'لا يوجد مزوّد رسائل مضبوط' };
  const provider = integration.provider || adapter.name || 'sms';
  if (['console', 'mock'].includes(provider)) return { skipped: true, reason: 'مزوّد تجريبي' };
  try {
    if (adapter.balance) {
      const answer = await adapter.balance({ credentials: integration.credentials || {}, config: integration.config || {} });
      if (answer?.supported) return { ok: true, provider };
    }
    let host = PROBE_HOSTS[provider];
    if (provider === 'panel') {
      const account = await require('./smsAccount').load();
      host = account ? new URL(account.config.api_url).hostname : null;
    }
    if (!host) return { skipped: true, reason: 'لا يوجد عنوان للفحص' };
    await reach(host);
    return { ok: true, provider };
  } catch (err) {
    return { ok: false, provider, error: String(err.providerMessage || err.message || err).slice(0, 300) };
  }
}

// Everyone in the administration who may open the integrations page (super administrators and holders of integrations.manage).
async function administrators() {
  const { hasPermission } = require('../middleware/roleCheck');
  const rows = await query("SELECT id, is_super_admin, permissions FROM users WHERE (role = 'admin' OR COALESCE(to_jsonb(users)->>'is_admin', '0') IN ('1', 'true')) AND is_active = 1 AND is_blocked = 0 AND deleted_at IS NULL").catch(() => []);
  return rows.filter(row => {
    let permissions = row.permissions;
    if (typeof permissions === 'string') { try { permissions = JSON.parse(permissions); } catch (_) { permissions = []; } }
    return hasPermission({ ...row, role: 'admin', permissions: Array.isArray(permissions) ? permissions : [] }, 'integrations.manage');
  });
}
async function tellAdmins(type, title, body) {
  for (const admin of await administrators()) {
    await notificationService.notifyUser(admin.id, { type, title, body, link: '/admin/integrations' }).catch(() => {});
  }
}

// Feed one result into the state machine. `now` and the clock-free design keep it testable.
async function record({ ok, provider = null, error = null, source = 'probe', now = new Date() }) {
  const state = (await queryOne('SELECT * FROM sms_health_state WHERE id = 1')) || { fail_streak: 0, status: 'unknown' };
  const open = await queryOne('SELECT * FROM sms_outages WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1');
  if (ok) {
    await query("UPDATE sms_health_state SET status = 'up', fail_streak = 0, last_check_at = ?, last_ok_at = ?, provider = ? WHERE id = 1", [now, now, provider]);
    if (open) {
      // Close it once, even when two workers report the recovery together.
      const closed = await query('UPDATE sms_outages SET ended_at = ? WHERE id = ? AND ended_at IS NULL', [now, open.id]);
      if (closed.affectedRows) {
        const seconds = (now.getTime() - new Date(open.started_at).getTime()) / 1000;
        await tellAdmins('sms_recovered', 'عادت خدمة الرسائل النصية', `انقطعت ${duration(seconds)} ثم عادت. السجل في صفحة «التكاملات».`);
        return { recovered: true, seconds };
      }
    }
    return {};
  }
  const streak = Number(state.fail_streak || 0) + 1;
  await query("UPDATE sms_health_state SET status = ?, fail_streak = ?, last_check_at = ?, last_error = ?, provider = ? WHERE id = 1",
    [open || streak >= FAILS_TO_OPEN ? 'down' : state.status === 'up' ? 'up' : 'unknown', streak, now, error, provider]);
  if (!open && streak >= FAILS_TO_OPEN) {
    // The outage began with the first failure of the streak, not the one that confirmed it.
    const began = new Date(now.getTime() - (streak - 1) * EVERY_MS * (source === 'probe' ? 1 : 0));
    await query('INSERT INTO sms_outages (started_at, provider, source, error) VALUES (?, ?, ?, ?)', [began, provider, source, error]);
    await tellAdmins('sms_outage', 'توقفت خدمة الرسائل النصية', `تعذّر الوصول لمزوّد الرسائل${provider ? ` (${provider})` : ''}: ${error || 'بلا تفاصيل'}. رموز التحقق لن تصل حتى تعود الخدمة.`);
    return { opened: true };
  }
  return {};
}

// A real send reported its result (phoneCodeService, verificationService).
const recordSend = (ok, provider, error) => record({ ok, provider, error: ok ? null : String(error || '').slice(0, 300), source: 'send' }).catch(() => ({}));

// The five-minute check. One server copy at a time: the claim is a conditional update of the last check time.
async function check({ force = false, now = new Date(), probeFn = probe } = {}) {
  if (!force) {
    const claimed = await query("UPDATE sms_health_state SET last_check_at = ? WHERE id = 1 AND (last_check_at IS NULL OR last_check_at <= ?)", [now, new Date(now.getTime() - EVERY_MS + 5000)]);
    if (!claimed.affectedRows) return { skipped: true };
  }
  const result = await probeFn();
  if (result.skipped) return result;
  await record({ ok: result.ok, provider: result.provider, error: result.error, source: 'probe', now });
  return result;
}

async function report(days = 30) {
  const state = await queryOne('SELECT * FROM sms_health_state WHERE id = 1');
  const since = new Date(Date.now() - days * 86400000);
  const outages = (await query('SELECT * FROM sms_outages WHERE started_at >= ? OR ended_at IS NULL ORDER BY started_at DESC LIMIT 200', [since])).map(row => {
    const end = row.ended_at ? new Date(row.ended_at) : new Date();
    return { id: row.id, started_at: row.started_at, ended_at: row.ended_at, ongoing: !row.ended_at, provider: row.provider, source: row.source, error: row.error,
      duration_seconds: Math.max(0, Math.round((end - new Date(row.started_at)) / 1000)) };
  });
  const downSeconds = outages.reduce((sum, o) => sum + Math.min(o.duration_seconds, days * 86400), 0);
  return { status: state?.status || 'unknown', last_check_at: state?.last_check_at || null, last_ok_at: state?.last_ok_at || null, last_error: state?.last_error || null,
    provider: state?.provider || null, days, outage_count: outages.length, down_seconds: downSeconds,
    availability_percent: Math.round((1 - Math.min(downSeconds, days * 86400) / (days * 86400)) * 10000) / 100, outages };
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => { check().catch(err => logger.warn('SMS health check failed:', err.message)); }, 60 * 1000);
  timer.unref();
}

module.exports = { check, record, recordSend, report, probe, start, duration, FAILS_TO_OPEN, EVERY_MS };
