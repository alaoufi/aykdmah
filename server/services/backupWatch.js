// AYK-583 (the owner: «فحص آلي ينبه المالك إذا لم تُرفع النسخة اليومية إلى R2 … يتحقق أن آخر نسخة مرفوعة فعلًا بتاريخها
// وحجمها، لا وجود كود الرفع فقط»). Every day, two hours after the nightly backup starts (00:30 UTC → checked from
// 02:30 UTC), the list of what is REALLY in the R2 bucket is read (backupReport, read-only key) and judged:
//   ok           a backup uploaded today (UTC), not suspiciously small
//   missing      nothing uploaded today: the newest one is older
//   small        today's upload is under 1 MB or under a third of the one before it
//   unreadable   the bucket could not be read (R2 unreachable, or the key refused)
//   off          no read key on this server (the page says how to set it)
// Anything but «ok» is told to the administrators who may see the backups (a notification in the administration, and
// on their phones where notifications are on), with the date of the last good upload and the reason when known (the
// backup script's own last state, status.json). The verdict is kept, so the page shows it and a day is told once.
const { queryOne, query } = require('../config/database');
const logger = require('../utils/logger');

const SETTING = 'backup_watch_state';
const MIN_BYTES = 1024 * 1024;
const CHECK_FROM_MINUTES = 150; // 02:30 UTC: the nightly run starts at 00:30 UTC (setup-server.sh)

const dayOf = at => new Date(at).toISOString().slice(0, 10);

// Pure: what the bucket's list says about today's upload. `status` is backupReport.status(); `lastRun` the script's status.json.
function evaluate(status, now = Date.now(), lastRun = null) {
  const today = dayOf(now);
  const base = { checked_at: new Date(now).toISOString(), day: today };
  if (!status || status.configured === false) return { ...base, verdict: 'off', ok: false };
  if (status.error) return { ...base, verdict: 'unreadable', ok: false, reason: status.error };
  const list = [...(status.backups || [])].sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
  const newest = list[0] || null;
  const todays = list.filter(o => dayOf(o.modified) === today);
  const lastGood = list.find(o => Number(o.size) >= MIN_BYTES) || null;
  const last = lastGood && { name: lastGood.name, modified: lastGood.modified, size: Number(lastGood.size) };
  // Why, when the script itself said so: it failed at a step (uploading, dumping…), or never ran today.
  const ranToday = lastRun && dayOf(lastRun.updated || lastRun.finished || lastRun.started || 0) === today;
  const reason = lastRun && ranToday && lastRun.state === 'failed' ? `failed_${lastRun.step || 'unknown'}`
    : lastRun && !ranToday ? 'did_not_run' : lastRun && lastRun.state === 'running' ? 'still_running' : null;
  if (!todays.length) return { ...base, verdict: 'missing', ok: false, newest: newest && { name: newest.name, modified: newest.modified, size: Number(newest.size) }, last_good: last, reason };
  const mine = todays[0];
  const before = list.find(o => dayOf(o.modified) !== today && Number(o.size) >= MIN_BYTES);
  const small = Number(mine.size) < MIN_BYTES || (before && Number(mine.size) < Number(before.size) / 3);
  const uploaded = { name: mine.name, modified: mine.modified, size: Number(mine.size) };
  if (small) return { ...base, verdict: 'small', ok: false, newest: uploaded, last_good: before ? { name: before.name, modified: before.modified, size: Number(before.size) } : null, reason };
  return { ...base, verdict: 'ok', ok: true, newest: uploaded, last_good: uploaded };
}

// Each of the last days (UTC) with what was really uploaded on it: the report's «upload to R2» column.
// A day with nothing is a row too, so a gap is seen at a glance. Today, before the check time, is «not due yet».
function days(status, now = Date.now(), count = 14) {
  if (!status || status.configured === false || status.error) return [];
  const list = status.backups || [];
  const today = dayOf(now);
  const minutes = new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes();
  const oldest = list.length ? dayOf(list.reduce((min, o) => (String(o.modified) < min ? String(o.modified) : min), String(list[0].modified))) : today;
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const day = dayOf(now - i * 24 * 3600e3);
    if (day < oldest && i > 0) break; // before the first backup ever kept: not a gap
    const of = list.filter(o => dayOf(o.modified) === day).sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
    const best = of.find(o => o.automatic) || of[0] || null;
    rows.push({ day, uploaded: Boolean(best), pending: !best && day === today && minutes < CHECK_FROM_MINUTES,
      at: best?.modified || null, size: best ? Number(best.size) : null, name: best?.name || null, count: of.length,
      small: Boolean(best) && Number(best.size) < MIN_BYTES });
  }
  return rows;
}

// The administration is Arabic only (the owner's rule): its notices are written here, not in the language files.
const size = bytes => `${(Number(bytes) / 1048576).toFixed(1)} م.ب`;
const when = iso => (iso ? `${String(iso).slice(0, 10)} ${String(iso).slice(11, 16)} UTC` : '—');
const REASONS = {
  failed_uploading: 'سكربت النسخ أبلغ أن الرفع إلى R2 فشل', failed_dumping: 'سكربت النسخ فشل عند تصدير قاعدة البيانات', failed_encrypting: 'سكربت النسخ فشل عند التشفير',
  did_not_run: 'سكربت النسخ لم يعمل اليوم (مؤقّت الخادم متوقف؟)', still_running: 'سكربت النسخ ما زال يعمل',
  access_denied: 'مفتاح القراءة رُفض من R2', r2_unreachable: 'تعذّر الوصول إلى R2',
};
const reasonText = reason => (reason ? REASONS[reason] || (String(reason).startsWith('failed_') ? `سكربت النسخ فشل عند الخطوة «${String(reason).slice(7)}»` : String(reason)) : 'السبب غير معروف من هنا؛ راجع سجل النسخ على الخادم');
function notice(result) {
  const last = result.last_good ? `آخر نسخة سليمة في R2: ${when(result.last_good.modified)} (${size(result.last_good.size)}).` : 'لا توجد أي نسخة سليمة في R2.';
  if (result.verdict === 'missing') return { title: 'النسخة الاحتياطية اليومية لم تُرفع إلى R2', body: `${last} السبب: ${reasonText(result.reason)}.` };
  if (result.verdict === 'small') return { title: 'النسخة الاحتياطية المرفوعة اليوم صغيرة على غير العادة', body: `حجمها ${size(result.newest.size)}. ${result.last_good ? `السابقة: ${when(result.last_good.modified)} (${size(result.last_good.size)}).` : ''} السبب: ${reasonText(result.reason)}.` };
  if (result.verdict === 'unreadable') return { title: 'تعذّر التحقق من رفع النسخة الاحتياطية إلى R2', body: `السبب: ${reasonText(result.reason)}. لم يُعرف هل رُفعت نسخة اليوم.` };
  if (result.verdict === 'off') return { title: 'فحص رفع النسخ الاحتياطية غير مفعّل', body: 'مفتاح القراءة من R2 غير مضبوط على الخادم، فلا يُعرف هل تُرفع النسخ. الإعداد في صفحة «تقرير النسخ الاحتياطية».' };
  return null;
}

async function readState() {
  const row = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [SETTING]).catch(() => null);
  try { return row?.setting_value ? JSON.parse(row.setting_value) : null; } catch (_) { return null; }
}
async function saveState(state) {
  await query(`INSERT INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description)
    VALUES (?, ?, 'json', 'system', 0, 'نتيجة آخر فحص لرفع النسخة الاحتياطية اليومية إلى R2')
    ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`, [SETTING, JSON.stringify(state)]);
}

async function readers() {
  const { hasPermission } = require('../middleware/roleCheck');
  const admins = await query("SELECT id, role, is_super_admin, permissions FROM users WHERE (is_admin = 1 OR role = 'admin') AND is_active = 1 AND deleted_at IS NULL");
  return admins.filter(a => {
    let permissions = a.permissions; if (typeof permissions === 'string') { try { permissions = JSON.parse(permissions); } catch (_) { permissions = []; } }
    return hasPermission({ ...a, role: 'admin', is_super_admin: Number(a.is_super_admin) ? 1 : 0, permissions: Array.isArray(permissions) ? permissions : [] }, 'activity_logs.view');
  }).map(a => a.id);
}

// One check: judge, keep the verdict, tell the administrators (once a day; «off» once a week). The parts that reach
// outside are passed in, so a test proves «alert when the upload is absent, none when it is there» without R2.
async function check({ now = Date.now(), status, lastRun, notify, previous, save } = {}) {
  const report = status !== undefined ? status : await require('./backupReport').status({ fresh: true });
  const run = lastRun !== undefined ? lastRun : require('./backupRequest').state(now).last || null;
  const result = evaluate(report, now, run);
  const before = previous !== undefined ? previous : await readState();
  const message = notice(result);
  const toldToday = before && before.told_day === result.day && before.verdict === result.verdict;
  const offRecently = result.verdict === 'off' && before?.told_at && now - Date.parse(before.told_at) < 7 * 24 * 3600e3;
  let told = false;
  if (message && !toldToday && !offRecently) {
    const send = notify || (async (ids, payload) => require('./notificationService').broadcast(ids, payload));
    await send(notify ? null : await readers(), { type: 'maintenance', title: message.title, body: message.body.slice(0, 300), link: '/admin/reports/backups' });
    told = true;
  }
  const state = { ...result, told_day: told ? result.day : (toldToday ? before.told_day : before?.told_day || null), told_at: told ? new Date(now).toISOString() : before?.told_at || null };
  await (save || saveState)(state);
  return { ...state, told };
}

// From 02:30 UTC, once a day, by the one server copy that does background work; looked at every ten minutes.
function start() {
  if (process.env.NODE_ENV === 'test') return;
  const tick = async () => {
    const now = new Date();
    if (now.getUTCHours() * 60 + now.getUTCMinutes() < CHECK_FROM_MINUTES) return;
    const before = await readState();
    if (before?.day === dayOf(now) && before.verdict === 'ok') return; // today's upload is already seen
    if (before?.day === dayOf(now) && Date.now() - Date.parse(before.checked_at) < 3 * 3600e3) return; // not ok: looked at again every 3 hours
    await check().catch(err => logger.warn('Backup watch failed:', err.message));
  };
  setTimeout(tick, 4 * 60 * 1000).unref();
  setInterval(tick, 10 * 60 * 1000).unref();
}

module.exports = { evaluate, notice, check, readState, days, start, SETTING };
