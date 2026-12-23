const net = require('net');
const { query, queryOne } = require('../config/database');
const logger = require('../utils/logger');
const { RIYADH_TODAY, riyadhDate } = require('../utils/riyadh');

// AYK-550 (the owner: «صيانة دورية تفحص كل الكود: روابط مقطوعة، إحصائيات خطأ، بيانات ناقصة، تنظيف قاعدة البيانات، والتأكد من ربط كل الـAPI حتى OTP»).
// Runs inside the server (the only place that sees the real data and the real settings) every day at 02:40 Riyadh time and when the
// administration asks. It only READS, except the cleanup of data that is expired by its own nature (listed in CLEANUP, each with its
// age); everything is reported on «الصيانة» in the administration, and the administrators are told when something needs them.
// A status is 'ok', 'warn' (needs a look) or 'fail' (a service the site depends on is not working).
const num = value => Number(value || 0);
const SUPPORTED_LANGS = ['ar', 'en', 'ur', 'bn', 'hi', 'ml', 'fil', 'id', 'ne', 'am', 'tr'];
const ago = (date) => (date ? Math.round((Date.now() - new Date(date).getTime()) / 60000) : null);
const minutesText = minutes => (minutes === null ? 'لم يحدث' : minutes < 90 ? `قبل ${minutes} دقيقة` : minutes < 2880 ? `قبل ${Math.round(minutes / 60)} ساعة` : `قبل ${Math.round(minutes / 1440)} يومًا`);

const result = (status, detail, extra = {}) => ({ status, detail, ...extra });
const count = async (sql, params = []) => num((await queryOne(sql, params))?.n);

// ---- links: the services the site depends on ---------------------------------------------------------------------------------
const LINKS = {
  async sms_link() {
    const state = await queryOne('SELECT * FROM sms_health_state WHERE id = 1');
    if (!state || state.status === 'unknown' || !state.last_check_at) return result('warn', 'لم يُفحص رابط مزوّد الرسائل (رمز التحقق) بعد.');
    const minutes = ago(state.last_check_at);
    if (state.status === 'down') return result('fail', `رابط مزوّد الرسائل معطّل (رمز التحقق لا يصل): ${state.last_error || 'بلا تفاصيل'}. آخر نجاح: ${minutesText(ago(state.last_ok_at))}.`);
    if (minutes > 30) return result('warn', `فحص رابط الرسائل متوقف: آخر فحص ${minutesText(minutes)}.`);
    return result('ok', `رابط مزوّد الرسائل سليم، آخر فحص ${minutesText(minutes)}.`);
  },
  async sms_provider() {
    const { resolveActive } = require('./integrations');
    const active = await resolveActive('sms').catch(() => ({ adapter: null }));
    if (!active.adapter) return result(process.env.NODE_ENV === 'production' ? 'fail' : 'warn', 'لا مزوّد رسائل فعّال: رمز التحقق (OTP) لن يصل لأحد.');
    const provider = active.integration?.provider || '';
    const account = await require('./smsAccount').load().catch(() => null);
    const sender = account?.config?.sender || active.integration?.credentials?.sender || active.integration?.credentials?.sender_name || active.integration?.config?.sender || '';
    if (!sender) return result('warn', `مزوّد الرسائل (${provider || 'لوحة الإدارة'}) فعّال لكن اسم المرسل غير مضبوط.`);
    return result('ok', `مزوّد الرسائل الفعّال: ${provider || 'لوحة الإدارة'}، اسم المرسل «${sender}».`);
  },
  // Codes issued in the last day against codes used: if people ask for codes and none is ever used, the messages are not arriving.
  async otp_delivery() {
    const row = await queryOne(`SELECT COUNT(*) AS issued, COUNT(*) FILTER (WHERE consumed_at IS NOT NULL) AS used FROM phone_codes WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '1 day'`);
    const issued = num(row?.issued); const used = num(row?.used);
    if (issued >= 5 && used === 0) return result('fail', `صدر ${issued} رمز تحقق خلال 24 ساعة ولم يُستعمل أي منها: الرسائل لا تصل غالبًا.`, { issued, used });
    if (issued >= 10 && used / issued < 0.3) return result('warn', `صدر ${issued} رمز تحقق خلال 24 ساعة واستُعمل منها ${used} فقط (${Math.round((used / issued) * 100)}%).`, { issued, used });
    return result('ok', issued ? `رموز التحقق خلال 24 ساعة: صدر ${issued}، واستُعمل ${used}.` : 'لم تصدر رموز تحقق خلال 24 ساعة.', { issued, used });
  },
  // The text of the verification message: a leftover name of another site in it (it once ended with jdtna.sa) is wrong.
  async otp_text() {
    const rows = await query(`SELECT lang, text_key, text_value FROM ui_text_overrides WHERE text_key LIKE '%sms%' OR text_key LIKE '%otp%'`);
    const foreign = rows.filter(r => /jdtna|jdatna|جدتنا/i.test(r.text_value || ''));
    const empty = rows.filter(r => !String(r.text_value || '').trim());
    if (foreign.length) return result('fail', `نص رسالة التحقق يذكر موقعًا آخر (${foreign.map(r => `${r.text_key}/${r.lang}`).slice(0, 3).join('، ')}).`);
    if (empty.length) return result('warn', `نص فارغ في رسائل التحقق (${empty.map(r => `${r.text_key}/${r.lang}`).slice(0, 3).join('، ')}).`);
    return result('ok', 'نصوص رسائل التحقق لا تذكر موقعًا آخر ولا فراغًا.');
  },
  // Every enabled link tool on the integrations page: green = its last test passed (never tested = not proven).
  async integrations() {
    const rows = await query('SELECT type, provider, label, last_test_at, last_test_ok, last_test_message FROM api_integrations WHERE is_enabled = 1');
    if (!rows.length) return result('ok', 'لا أدوات ربط مفعّلة في صفحة التكاملات.');
    const bad = rows.filter(r => r.last_test_at && !num(r.last_test_ok));
    const never = rows.filter(r => !r.last_test_at);
    const name = r => `${r.label || r.provider} (${r.type})`;
    if (bad.length) return result('fail', `أدوات ربط فشل آخر اختبار لها: ${bad.map(name).join('، ')}.`);
    if (never.length) return result('warn', `أدوات ربط مفعّلة لم تُختبر قط: ${never.map(name).join('، ')}.`);
    return result('ok', `${rows.length} أداة ربط مفعّلة، نجح آخر اختبار لكلٍّ منها.`);
  },
  async push() {
    const env = require('../config/env');
    const web = Boolean(env.PUSH?.PUBLIC_KEY && env.PUSH?.PRIVATE_KEY);
    const apple = Boolean(process.env.APNS_KEY_ID || process.env.APNS_TEAM_ID);
    const subscribers = await count('SELECT COUNT(*) AS n FROM push_subscriptions');
    const tokens = await count('SELECT COUNT(*) AS n FROM native_push_tokens');
    if (!web) return result('warn', 'مفاتيح إشعارات المتصفح (VAPID) غير مضبوطة: لن تصل إشعارات للمتصفحات.', { subscribers, tokens });
    return result('ok', `إشعارات المتصفح مضبوطة (${subscribers} مشترك)، وتطبيق الأندرويد ${tokens} جهاز${apple ? '، وآبل مضبوطة' : ''}.`, { subscribers, tokens });
  },
  async media_storage() {
    const storage = require('./objectStorage');
    if (!storage.enabled()) return result(process.env.NODE_ENV === 'production' ? 'warn' : 'ok', 'تخزين الصور على R2 غير مضبوط: تُحفظ الملفات في قاعدة البيانات.');
    const row = await queryOne("SELECT object_key FROM uploaded_media WHERE storage = 'r2' AND object_key IS NOT NULL ORDER BY created_at DESC LIMIT 1");
    if (!row) return result('ok', 'تخزين R2 مضبوط، ولا ملفات عليه بعد.');
    try {
      const head = await storage.head(row.object_key);
      return head ? result('ok', 'تخزين الصور R2 يستجيب، وآخر ملف محفوظ موجود.') : result('warn', 'آخر ملف في R2 لم يُعثر عليه.');
    } catch (err) { return result('fail', `تخزين الصور R2 لا يستجيب: ${String(err.message || err).slice(0, 120)}`); }
  },
  async calls_server() {
    const url = process.env.LIVEKIT_URL || '';
    if (!url) return result('warn', 'عنوان خادم المكالمات (LiveKit) غير مضبوط.');
    const http = url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
    try {
      const host = new URL(http).hostname;
      if (net.isIP(host) && /^(10\.|127\.|192\.168\.)/.test(host)) return result('warn', 'عنوان المكالمات داخلي.');
      const response = await fetch(http, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
      return response.status >= 500 ? result('fail', `خادم المكالمات رد برمز ${response.status}.`) : result('ok', `خادم المكالمات يستجيب (${response.status}).`);
    } catch (err) { return result('fail', `خادم المكالمات لا يستجيب: ${String(err.message || err).slice(0, 100)}`); }
  },
  async visitor_tracking() {
    const row = await queryOne(`SELECT (SELECT COUNT(*) FROM visit_sessions WHERE started_at > CURRENT_TIMESTAMP - INTERVAL '1 day') AS sessions,
      (SELECT COALESCE(SUM(visitors), 0) FROM visit_days WHERE day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date - 1) AS counted`);
    if (num(row?.counted) >= 10 && num(row?.sessions) === 0) return result('fail', `عدّاد الزوار سجّل ${num(row.counted)} زائرًا ولم تُسجَّل أي زيارة في «مصادر الزوار»: التتبع لا يعمل.`);
    return result('ok', `مصادر الزوار تسجّل: ${num(row?.sessions)} زيارة خلال 24 ساعة.`);
  },
  async geo_data() {
    const row = await queryOne('SELECT COUNT(*) AS n, MAX(loaded_at) AS at FROM geo_city_sa');
    if (!num(row?.n)) return result('warn', 'قاعدة مدن الزوار (DB-IP) لم تُحمَّل بعد: المدن والمناطق تظهر «غير معروف». تُحمَّل تلقائيًا بعد تشغيل الخادم.');
    const days = Math.round(ago(row.at) / 1440);
    return days > 40 ? result('warn', `قاعدة مدن الزوار قديمة (${days} يومًا).`) : result('ok', `قاعدة مدن الزوار محدّثة (${num(row.n)} مدى، قبل ${days} يومًا).`);
  },
};

// ---- the statistics must agree ----------------------------------------------------------------------------------------------
const STATS = {
  // The public number of providers (the site's home) and the providers that have a profile are two ways of counting the same people.
  async providers_vs_profiles() {
    const publicCount = await count("SELECT COUNT(*) AS n FROM users WHERE role='provider' AND is_active=1 AND deleted_at IS NULL AND hidden_at IS NULL");
    const withProfile = await count("SELECT COUNT(*) AS n FROM users u WHERE u.role='provider' AND u.is_active=1 AND u.deleted_at IS NULL AND u.hidden_at IS NULL AND EXISTS (SELECT 1 FROM provider_profiles pp WHERE pp.user_id = u.id)");
    return publicCount === withProfile ? result('ok', `مقدمو الخدمة: ${publicCount}، ولكلٍّ منهم ملف.`) : result('warn', `عدد مقدمي الخدمة المعلن ${publicCount} وفيهم ${publicCount - withProfile} بلا ملف: يظهرون في الإحصائيات ولا يظهرون في الدليل.`, { missing: publicCount - withProfile });
  },
  async requests_by_status() {
    const total = await count('SELECT COUNT(*) AS n FROM requests WHERE deleted_at IS NULL');
    const byStatus = await query('SELECT status, COUNT(*) AS n FROM requests WHERE deleted_at IS NULL GROUP BY status');
    const sum = byStatus.reduce((s, r) => s + num(r.n), 0);
    return total === sum ? result('ok', `الطلبات: ${total}، ومجموع الحالات يطابقها.`) : result('warn', `مجموع الطلبات ${total} لا يطابق مجموع حالاتها ${sum}.`);
  },
  // The public figures (the home page) never exceed the whole they are a part of.
  async public_vs_total() {
    const pub = await count("SELECT COUNT(*) AS n FROM requests WHERE deleted_at IS NULL AND hidden_at IS NULL AND direct_provider_id IS NULL");
    const all = await count('SELECT COUNT(*) AS n FROM requests WHERE deleted_at IS NULL');
    const completed = await count("SELECT COUNT(*) AS n FROM requests WHERE status = 'completed' AND deleted_at IS NULL AND hidden_at IS NULL");
    return pub > all || completed > all ? result('fail', `إحصائيات الطلبات المعلنة أكبر من الإجمالي (معلن ${pub}، منفّذ ${completed}، إجمالي ${all}).`) : result('ok', `الطلبات المعلنة ${pub} من ${all}، المنفّذ ${completed}.`);
  },
  async offers_counter() {
    const rows = await query(`SELECT r.id, r.offers_count, (SELECT COUNT(*) FROM offers o WHERE o.request_id = r.id) AS real FROM requests r WHERE r.deleted_at IS NULL AND r.offers_count <> (SELECT COUNT(*) FROM offers o WHERE o.request_id = r.id) LIMIT 20`);
    return rows.length ? result('warn', `عدّاد العروض يخالف الواقع في ${rows.length}+ طلب (مثل الطلب ${rows[0].id}: المعروض ${rows[0].offers_count} والفعلي ${rows[0].real}).`, { ids: rows.map(r => r.id) }) : result('ok', 'عدّاد العروض في كل طلب يطابق عروضه.');
  },
};

// ---- data that is missing or orphaned -------------------------------------------------------------------------------------
const issue = (n, text, warn = 'warn', extra = {}) => (n ? result(warn, `${n} ${text}`, { n, ...extra }) : null);
const DATA = {
  async providers_without_profession() {
    const n = await count(`SELECT COUNT(*) AS n FROM users u JOIN provider_profiles pp ON pp.user_id = u.id WHERE u.role = 'provider' AND u.deleted_at IS NULL AND u.is_active = 1
      AND pp.category_id IS NULL AND (pp.service_ids IS NULL OR pp.service_ids = '[]'::jsonb)`);
    return issue(n, 'مقدم خدمة بلا مهنة (لن يصله أي طلب). ما كتبوه يظهر في «المهن المقترحة» وبطاقة المستخدم.') || result('ok', 'لكل مقدم خدمة مهنة.');
  },
  async users_without_contact() {
    const n = await count("SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND role IN ('client','provider') AND COALESCE(TRIM(phone), '') = '' AND COALESCE(TRIM(email), '') = ''");
    return issue(n, 'حساب بلا جوال ولا بريد (لا يمكن التواصل معه ولا استرجاع حسابه).') || result('ok', 'لكل حساب جوال أو بريد.');
  },
  async duplicate_phones() {
    const rows = await query("SELECT phone, COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND COALESCE(TRIM(phone), '') <> '' GROUP BY phone HAVING COUNT(*) > 1 LIMIT 10");
    return rows.length ? result('warn', `${rows.length} رقم جوال مسجّل لأكثر من حساب.`, { n: rows.length }) : result('ok', 'لا أرقام جوال مكررة.');
  },
  async requests_broken_refs() {
    const n = await count(`SELECT COUNT(*) AS n FROM requests r WHERE r.deleted_at IS NULL AND r.status = 'open' AND (
      (r.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.id = r.category_id AND c.deleted_at IS NULL))
      OR (r.service_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM services s WHERE s.id = r.service_id AND s.deleted_at IS NULL))
      OR (r.city_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cities c WHERE c.id = r.city_id)))`);
    return issue(n, 'طلب مفتوح مرتبط بمهنة أو خدمة أو مدينة محذوفة.') || result('ok', 'كل الطلبات المفتوحة مرتبطة بمهنة وخدمة ومدينة موجودة.');
  },
  async offers_orphans() {
    const n = await count('SELECT COUNT(*) AS n FROM offers o WHERE NOT EXISTS (SELECT 1 FROM requests r WHERE r.id = o.request_id) OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = o.provider_id)');
    return issue(n, 'عرض يتيم (طلبه أو صاحبه غير موجود).') || result('ok', 'لا عروض يتيمة.');
  },
  async conversations_incomplete() {
    const n = await count('SELECT COUNT(*) AS n FROM conversations c WHERE (SELECT COUNT(*) FROM conversation_participants p WHERE p.conversation_id = c.id) < 2');
    return issue(n, 'محادثة بأقل من طرفين.') || result('ok', 'كل المحادثات بطرفين.');
  },
  async categories_without_services() {
    const n = await count(`SELECT COUNT(*) AS n FROM categories c WHERE c.deleted_at IS NULL AND c.is_active = 1 AND NOT EXISTS (SELECT 1 FROM services s WHERE s.category_id = c.id AND s.deleted_at IS NULL AND s.is_active = 1)`);
    return issue(n, 'مهنة فعّالة بلا أي خدمة (تظهر للزوار فارغة؛ المهن المعتمدة حديثًا تحتاج خدماتها).') || result('ok', 'لكل مهنة فعّالة خدمات.');
  },
  async missing_translations() {
    const langs = SUPPORTED_LANGS.map(l => `'${l}'`).join(', ');
    const rows = await query(`SELECT 'مهنة' AS kind, id FROM categories WHERE deleted_at IS NULL AND is_active = 1 AND (name_translations IS NULL OR (SELECT COUNT(*) FROM jsonb_object_keys(name_translations::jsonb) k WHERE k IN (${langs})) < ${SUPPORTED_LANGS.length}) LIMIT 100`);
    const services = await query(`SELECT 'خدمة' AS kind, id FROM services WHERE deleted_at IS NULL AND is_active = 1 AND (name_translations IS NULL OR (SELECT COUNT(*) FROM jsonb_object_keys(name_translations::jsonb) k WHERE k IN (${langs})) < ${SUPPORTED_LANGS.length}) LIMIT 100`).catch(() => []);
    const n = rows.length + services.length;
    return n ? result('warn', `${rows.length} مهنة و${services.length} خدمة ناقصة الترجمة في بعض اللغات (تُعاد المحاولة تلقائيًا كل بضع ساعات).`, { n }) : result('ok', 'كل المهن والخدمات مترجمة للغات الإحدى عشرة.');
  },
  async stale_suggestions() {
    const n = await count("SELECT COUNT(DISTINCT name_key) AS n FROM profession_suggestions WHERE status = 'pending' AND created_at < CURRENT_TIMESTAMP - INTERVAL '3 days'");
    return issue(n, 'مهنة مقترحة تنتظر موافقة الإدارة منذ أكثر من 3 أيام.') || result('ok', 'لا مهن مقترحة متأخرة.');
  },
  async test_accounts() {
    const n = await count("SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND COALESCE(email, '') LIKE '%@ayk-test.local'");
    return n ? result('warn', `${n} حساب تجريبي (@ayk-test.local) في القاعدة الحقيقية؛ احذفها من المستخدمين إن لم تعد لازمة (لا يُحذف شيء آليًا).`, { n }) : result('ok', 'لا حسابات تجريبية.');
  },
};

// ---- the cleanup: only what is expired by its own nature ----------------------------------------------------------------
const CLEANUP = {
  'رموز التحقق بالجوال المنتهية (أقدم من يوم)': "DELETE FROM phone_codes WHERE COALESCE(consumed_at, expires_at) < CURRENT_TIMESTAMP - INTERVAL '1 day'",
  'رموز التحقق الأخرى المنتهية (أقدم من يوم)': "DELETE FROM verification_otps WHERE COALESCE(consumed_at, expires_at) < CURRENT_TIMESTAMP - INTERVAL '1 day'",
  'عدّادات تحديد المعدل المنتهية': 'DELETE FROM auth_rate_limits WHERE reset_at < CURRENT_TIMESTAMP',
  'ذاكرة مواقع العناوين (أقدم من 60 يومًا)': "DELETE FROM ip_geo_cache WHERE resolved_at < CURRENT_TIMESTAMP - INTERVAL '60 days'",
  'مشاهدات الصفحات اليومية (أقدم من يومين)': "DELETE FROM entity_views WHERE view_day < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date - 2",
  'إشعارات مقروءة (أقدم من 180 يومًا)': "DELETE FROM notifications WHERE is_read = 1 AND created_at < CURRENT_TIMESTAMP - INTERVAL '180 days'",
  'سجل استعمال التكاملات (أقدم من 180 يومًا)': "DELETE FROM api_usage_logs WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '180 days'",
  'زيارات الزوار (أقدم من 13 شهرًا)': "DELETE FROM visit_sessions WHERE started_at < CURRENT_TIMESTAMP - INTERVAL '13 months'",
  'نسخ تقارير الصيانة (غير آخر 60)': 'DELETE FROM maintenance_runs WHERE id NOT IN (SELECT id FROM maintenance_runs ORDER BY id DESC LIMIT 60)',
};

async function guarded(group, key, fn) {
  const started = Date.now();
  try { return { key, group, ...(await fn()), ms: Date.now() - started }; } catch (err) {
    return { key, group, status: 'warn', detail: `تعذّر هذا الفحص: ${String(err.message || err).slice(0, 160)}`, ms: Date.now() - started };
  }
}

async function run({ by = 'schedule', cleanup = true } = {}) {
  const startedAt = new Date();
  const checks = [];
  for (const [group, set] of [['links', LINKS], ['stats', STATS], ['data', DATA]]) for (const [key, fn] of Object.entries(set)) checks.push(await guarded(group, key, fn));
  const cleaned = [];
  if (cleanup) {
    for (const [label, sql] of Object.entries(CLEANUP)) {
      try { const res = await query(sql); cleaned.push({ label, deleted: num(res?.affectedRows ?? res?.rowCount) }); } catch (err) { cleaned.push({ label, error: String(err.message || err).slice(0, 120) }); }
    }
  }
  const tally = status => checks.filter(c => c.status === status).length;
  const report = { checks, cleaned };
  const row = await query('INSERT INTO maintenance_runs (started_at, finished_at, trigger_by, ok_count, warn_count, fail_count, report) VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)',
    [startedAt, by, tally('ok'), tally('warn'), tally('fail'), JSON.stringify(report)]);
  const id = row?.insertId || row?.[0]?.id;
  return { id, started_at: startedAt, trigger_by: by, ok: tally('ok'), warn: tally('warn'), fail: tally('fail'), ...report };
}

async function latest() {
  const row = await queryOne('SELECT * FROM maintenance_runs ORDER BY id DESC LIMIT 1');
  if (!row) return null;
  const report = typeof row.report === 'string' ? JSON.parse(row.report) : row.report || {};
  return { id: row.id, started_at: row.started_at, finished_at: row.finished_at, trigger_by: row.trigger_by, ok: row.ok_count, warn: row.warn_count, fail: row.fail_count, ...report };
}
const history = () => query('SELECT id, started_at, trigger_by, ok_count AS ok, warn_count AS warn, fail_count AS fail FROM maintenance_runs ORDER BY id DESC LIMIT 30');

// The administrators are told (once a run) when something needs them.
async function tell(run) {
  if (!run.warn && !run.fail) return;
  const bad = run.checks.filter(c => c.status !== 'ok');
  const { query: q } = require('../config/database');
  const { hasPermission } = require('../middleware/roleCheck');
  const admins = (await q("SELECT id, role, is_super_admin, permissions FROM users WHERE (is_admin = 1 OR role = 'admin') AND is_active = 1 AND deleted_at IS NULL")).map(a => ({ ...a, role: 'admin' }));
  const readers = admins.filter(a => {
    let permissions = a.permissions; if (typeof permissions === 'string') { try { permissions = JSON.parse(permissions); } catch (_) { permissions = []; } }
    return hasPermission({ ...a, is_super_admin: Number(a.is_super_admin) ? 1 : 0, permissions: Array.isArray(permissions) ? permissions : [] }, 'activity_logs.view');
  });
  await require('./notificationService').broadcast(readers.map(a => a.id), {
    type: 'maintenance', title: run.fail ? `الصيانة الدورية: ${run.fail} خلل يحتاج إصلاحًا` : `الصيانة الدورية: ${run.warn} ملاحظة`,
    body: bad.slice(0, 3).map(c => c.detail).join(' · ').slice(0, 300), link: '/admin/maintenance',
  });
}

let running = null;
function runOnce(options) {
  running = running || run(options).then(async result => { await tell(result).catch(() => {}); return result; }).finally(() => { running = null; });
  return running;
}

// Every day at 02:40 Riyadh time; checked every ten minutes by the one server copy that does background work.
function start() {
  if (process.env.NODE_ENV === 'test') return;
  const check = async () => {
    const now = new Date(Date.now() + 3 * 3600 * 1000); // Riyadh, UTC+3 all year
    if (now.getUTCHours() < 2 || (now.getUTCHours() === 2 && now.getUTCMinutes() < 40)) return;
    const last = await queryOne("SELECT 1 AS done FROM maintenance_runs WHERE trigger_by = 'schedule' AND " + riyadhDate('started_at') + " = " + RIYADH_TODAY).catch(() => ({ done: 1 }));
    if (!last) runOnce({ by: 'schedule' }).catch(err => logger.warn('Maintenance run failed:', err.message));
  };
  setTimeout(check, 3 * 60 * 1000).unref();
  setInterval(check, 10 * 60 * 1000).unref();
}

module.exports = { run, runOnce, latest, history, start, LINKS, STATS, DATA, CLEANUP };
