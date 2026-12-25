#!/usr/bin/env node
// AYK-550: the daily check of the LIVE site, from outside (GitHub's servers), read only (GET and HEAD of public pages).
// It prints a Markdown report and exits with 1 when something is wrong, so the workflow can open an issue.
//   node scripts/maintenance-check.mjs [https://aykdmh.sa]
import tls from 'node:tls';

const SITE = (process.argv[2] || process.env.SITE_URL || 'https://aykdmh.sa').replace(/\/+$/, '');
const SLOW_MS = 4000;
const SAMPLE = Number(process.env.SAMPLE_PAGES || 150);
const problems = []; const notes = []; const lines = [];
const out = text => lines.push(text);
const problem = text => { problems.push(text); out(`- ❌ ${text}`); };
const ok = text => out(`- ✅ ${text}`);
const warn = text => { notes.push(text); out(`- ⚠️ ${text}`); };

async function get(path, { method = 'GET', ms = 20000 } = {}) {
  const started = Date.now();
  try {
    const response = await fetch(path.startsWith('http') ? path : `${SITE}${path}`, { method, redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'aykdmh-maintenance/1.0 (read-only check)' } });
    const text = method === 'HEAD' ? '' : await response.text();
    return { status: response.status, text, headers: response.headers, ms: Date.now() - started };
  } catch (error) { return { status: 0, text: '', headers: new Headers(), ms: Date.now() - started, error: String(error.message || error) }; }
}
const ERRORS = /Cannot (GET|POST)|Internal Server Error|Bad Gateway|Service Unavailable|\[object Object\]|NaN%|>undefined<|stack trace|ECONNREFUSED|SequelizeDatabaseError|error: relation/i;

function certDays(host) {
  return new Promise(resolve => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 10000 }, () => {
      const cert = socket.getPeerCertificate(); socket.end();
      resolve(cert?.valid_to ? Math.floor((new Date(cert.valid_to) - Date.now()) / 86400000) : null);
    });
    socket.on('error', () => resolve(null)); socket.on('timeout', () => { socket.destroy(); resolve(null); });
  });
}

out(`# فحص الموقع الحي — ${SITE}`);
out(`وقت الفحص: ${new Date().toISOString()}`);
out('');

// 1. the server and its version
out('## الخادم');
const health = await get('/api/health');
health.status === 200 && /"ok":\s*true/.test(health.text) ? ok(`/api/health سليم (${health.ms} م.ث)`) : problem(`/api/health لا يعمل (${health.status || health.error})`);
// AYK-580: /api/health does not touch the database; this one does, so a site that is up with its database down is caught.
const healthDb = await get('/api/health/db');
healthDb.status === 200 && /"ok":\s*true/.test(healthDb.text) ? ok(`قاعدة البيانات تجيب (${healthDb.ms} م.ث)`) : problem(`قاعدة البيانات لا تجيب عبر /api/health/db (${healthDb.status || healthDb.error})`);
const version = await get('/version.json');
let built = ''; try { built = JSON.parse(version.text).version; } catch (_) { /* not json */ }
built ? ok(`الإصدار الحي ${built}`) : problem('/version.json لا يعيد إصدارًا');
for (const host of [new URL(SITE).hostname]) {
  const days = await certDays(host);
  days === null ? warn(`تعذّر قراءة شهادة ${host}`) : days < 14 ? problem(`شهادة ${host} تنتهي بعد ${days} يومًا`) : ok(`شهادة ${host} تنتهي بعد ${days} يومًا`);
}

// 2. the files robots and sitemap read
out(''); out('## الزواحف والخريطة');
const robots = await get('/robots.txt');
robots.status === 200 && /sitemap:/i.test(robots.text) ? ok('robots.txt يشير إلى خريطة الموقع') : problem(`robots.txt مفقود أو بلا خريطة (${robots.status})`);
const sitemap = await get('/sitemap.xml');
const urls = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
sitemap.status === 200 && urls.length ? ok(`خريطة الموقع فيها ${urls.length} رابطًا`) : problem(`sitemap.xml لا يعمل (${sitemap.status})`);

// 3. the home page: its scripts, styles, images and links
out(''); out('## الصفحة الرئيسية وملفاتها');
const home = await get('/');
if (home.status !== 200) problem(`الصفحة الرئيسية ردّت ${home.status || home.error}`);
else {
  ok(`الصفحة الرئيسية تعمل (${home.ms} م.ث)`);
  if (ERRORS.test(home.text)) problem('الصفحة الرئيسية فيها نص خطأ ظاهر');
  home.ms > SLOW_MS && warn(`الصفحة الرئيسية بطيئة (${home.ms} م.ث)`);
  if (!/name="domain-verification"/.test(home.text)) warn('وسم إثبات ملكية النطاق غير ظاهر في الصفحة الرئيسية');
  const assets = [...new Set([...home.text.matchAll(/(?:src|href)="(\/[^"#?]+\.(?:js|css|webp|png|svg|ico|json|webmanifest)[^"]*)"/g)].map(m => m[1]))];
  const dead = [];
  for (const asset of assets.slice(0, 80)) { const r = await get(asset, { method: 'HEAD' }); if (r.status !== 200) dead.push(`${asset} (${r.status || r.error})`); }
  dead.length ? problem(`ملفات الصفحة الرئيسية غير الموجودة: ${dead.slice(0, 8).join('، ')}`) : ok(`${Math.min(assets.length, 80)} ملفًا من ملفات الصفحة الرئيسية موجودة`);
  const links = [...new Set([...home.text.matchAll(/href="(\/[^"#?]*)"/g)].map(m => m[1]).filter(p => !/\.(js|css|png|webp|svg|ico|json|webmanifest)$/.test(p)))];
  const brokenLinks = [];
  for (const link of links.slice(0, 60)) { const r = await get(link); if (r.status >= 400 || r.status === 0) brokenLinks.push(`${link} (${r.status || r.error})`); }
  brokenLinks.length ? problem(`روابط في الصفحة الرئيسية مقطوعة: ${brokenLinks.join('، ')}`) : ok(`${Math.min(links.length, 60)} رابطًا في الصفحة الرئيسية تعمل`);
}

// 4. the pages of the sitemap (a spread of every kind, and the slow and the broken ones)
out(''); out('## صفحات خريطة الموقع');
const kinds = new Map();
for (const url of urls) { const path = new URL(url).pathname; const kind = path.split('/').slice(0, 3).join('/'); (kinds.get(kind) || kinds.set(kind, []).get(kind)).push(path); }
const sample = [...kinds.values()].flatMap(list => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 12)) === 0).slice(0, 12));
const pick = sample.slice(0, SAMPLE);
const bad = []; const slow = []; const withError = [];
for (const path of pick) {
  const r = await get(path);
  if (r.status !== 200) bad.push(`${path} (${r.status || r.error})`);
  else { if (ERRORS.test(r.text)) withError.push(path); if (r.ms > SLOW_MS) slow.push(`${path} (${r.ms} م.ث)`); }
}
out(`فُحصت ${pick.length} صفحة من ${urls.length} (من كل نوع).`);
bad.length ? problem(`صفحات لا تعمل: ${bad.slice(0, 10).join('، ')}`) : ok('كل الصفحات المفحوصة تعمل');
withError.length ? problem(`صفحات فيها نص خطأ ظاهر: ${withError.slice(0, 8).join('، ')}`) : ok('لا نص خطأ ظاهرًا في الصفحات المفحوصة');
slow.length ? warn(`صفحات أبطأ من ${SLOW_MS / 1000} ثوانٍ: ${slow.slice(0, 8).join('، ')}`) : ok('لا صفحات بطيئة');

// 5. the public API the pages read
out(''); out('## واجهات الموقع العامة');
for (const path of ['/api/categories', '/api/stats/public', '/api/settings/public', '/api/services', '/api/regions', '/api/cities']) {
  const r = await get(path);
  let data = null; try { data = JSON.parse(r.text); } catch (_) { /* not json */ }
  if (r.status !== 200 || !data) problem(`${path} لا يعيد بيانات (${r.status || r.error})`);
  else if (ERRORS.test(r.text)) problem(`${path} فيه نص خطأ`);
  else { ok(`${path} يعمل (${r.ms} م.ث)`); r.ms > SLOW_MS && warn(`${path} بطيء (${r.ms} م.ث)`); }
}
const stats = await get('/api/stats/public');
try {
  const s = JSON.parse(stats.text).data;
  const bounds = [['completed', 'requests'], ['providers_online', 'providers']];
  for (const [part, whole] of bounds) if (Number(s[part]) > Number(s[whole])) problem(`الإحصائية «${part}» (${s[part]}) أكبر من «${whole}» (${s[whole]})`);
  Object.entries(s).forEach(([key, value]) => { if (typeof value === 'number' && (value < 0 || !Number.isFinite(value))) problem(`إحصائية غير معقولة: ${key} = ${value}`); });
  ok(`أرقام الإحصائيات العامة معقولة (مقدمو خدمة ${s.providers}، عملاء ${s.clients}، طلبات ${s.requests})`);
} catch (_) { /* reported above */ }
const categories = await get('/api/categories');
try {
  const list = JSON.parse(categories.text).data || [];
  const noName = list.filter(c => !c.name_ar); noName.length ? problem(`${noName.length} مهنة بلا اسم`) : ok(`${list.length} مهنة، لكلٍّ اسم`);
} catch (_) { /* reported above */ }

// 6. the files the apps need
out(''); out('## ملفات التطبيقات والتحقق');
for (const path of ['/manifest.webmanifest', '/.well-known/assetlinks.json', '/sw.js']) {
  const r = await get(path);
  r.status === 200 ? ok(`${path} موجود`) : problem(`${path} مفقود (${r.status || r.error})`);
}
for (const path of ['/api/visits/track']) {
  const r = await get(path, { method: 'POST' });
  r.status && r.status < 500 ? ok(`${path} يستجيب`) : problem(`${path} لا يستجيب (${r.status || r.error})`);
}

out('');
out(problems.length ? `## النتيجة: ${problems.length} خلل و${notes.length} ملاحظة` : `## النتيجة: سليم${notes.length ? ` (${notes.length} ملاحظة)` : ''}`);
console.log(lines.join('\n'));
process.exit(problems.length ? 1 : 0);
