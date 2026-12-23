const crypto = require('crypto');
const { riyadhTime, riyadhDate } = require('../utils/riyadh');
const { query, queryOne } = require('../config/database');
const geoRanges = require('./geoRanges');
const geoip = require('./geoip');

// AYK-548 (the owner: «مصادر الزوار ومناطقهم للتسويق، وأي إحصائيات تفيد التسويق والانتشار، مرتبة»). One row for each visit
// (a session ends after 30 minutes without activity): where it came from, on what device, where and on what network,
// what the visitor did, and how far the sign-up went. The address is looked up here and never stored. Administration
// accounts are never counted. A visit is called real, a quick exit, or suspicious (a robot, a data-centre network, or the
// same visitor more than 30 times a day).
const SID = /^[A-Za-z0-9_-]{16,40}$/;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|headless|lighthouse|monitor|uptime|httpclient|scrapy|phantom/i;
const clip = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '') || null;
const num = (value, max) => Math.max(0, Math.min(max, Math.floor(Number(value) || 0)));

const visitorKey = req => crypto.createHash('sha256').update(`${req.ip || ''}|${req.headers?.['user-agent'] || ''}`).digest('hex').slice(0, 40);
const isAdminViewer = req => Boolean(req.user && (req.user.role === 'admin' || Number(req.user.is_admin) === 1 || Number(req.user.admin_account) === 1));

const PAID_MEDIUM = /^(cpc|ppc|paid|ads?|cpm|paidsocial|paid_social|display|video)$/i;
const CLICK_IDS = { ttclid: 'tiktok', sccid: 'snapchat', scid: 'snapchat', fbclid: 'facebook', gclid: 'google', msclkid: 'bing', twclid: 'x' };
const HOSTS = [
  [/(^|\.)google\./, 'google'], [/(^|\.)bing\.com$/, 'bing'], [/duckduckgo/, 'duckduckgo'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'x'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook'], [/(^|\.)instagram\.com$/, 'instagram'], [/snapchat\.com$/, 'snapchat'],
  [/tiktok\.com$/, 'tiktok'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'], [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
  [/(^|\.)(t\.me|telegram\.org)$/, 'telegram'], [/linkedin\.com$/, 'linkedin'],
];
const NAMES = { tiktok: 'tiktok', snapchat: 'snapchat', instagram: 'instagram', facebook: 'facebook', x: 'x', twitter: 'x', youtube: 'youtube', google: 'google', whatsapp: 'whatsapp', telegram: 'telegram', bing: 'bing' };

// What opened the page: the app browser of a platform (the page was opened from inside that app).
function inAppOf(ua) {
  if (/musical_ly|bytedancewebview|tiktok|trill/i.test(ua)) return 'tiktok';
  if (/snapchat/i.test(ua)) return 'snapchat';
  if (/instagram/i.test(ua)) return 'instagram';
  if (/fban|fbav|fb_iab/i.test(ua)) return 'facebook';
  if (/twitter/i.test(ua)) return 'x';
  if (/whatsapp/i.test(ua)) return 'whatsapp';
  return null;
}

// Source by priority: the campaign's own name, then the ad click id, then the referring site, then the app browser, else direct.
function sourceOf({ utm_source, utm_medium, utm_campaign, click, ref, own }, ua) {
  const inApp = inAppOf(ua);
  const medium = clip(utm_medium, 30) || '';
  let source = null; let paid = PAID_MEDIUM.test(medium) ? 1 : 0;
  const named = clip(utm_source, 40);
  if (named) source = NAMES[named.toLowerCase()] || named.toLowerCase();
  else if (click && CLICK_IDS[String(click).toLowerCase()]) { source = CLICK_IDS[String(click).toLowerCase()]; if (/^(ttclid|sccid|scid|gclid|msclkid|twclid)$/i.test(click)) paid = 1; }
  let host = null;
  try { host = ref ? new URL(ref).hostname.toLowerCase().replace(/^www\./, '') : null; } catch (_) { host = null; }
  if (host && own && host === String(own).toLowerCase().replace(/^www\./, '')) host = null; // our own pages are not a source
  if (!source && host) { const known = HOSTS.find(([re]) => re.test(host)); source = known ? known[1] : `site:${host.slice(0, 50)}`; }
  if (!source && inApp) source = inApp;
  return { source: source || 'direct', is_paid: paid, campaign: clip(utm_campaign, 80), referrer_host: host ? host.slice(0, 80) : null, in_app: inApp };
}

function deviceOf(ua) {
  const device = /ipad|tablet|(android(?!.*mobile))/i.test(ua) ? 'tablet' : /mobi|iphone|android/i.test(ua) ? 'mobile' : 'desktop';
  const os = /iphone|ipad|ipod/i.test(ua) ? 'iOS' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'macOS' : /linux/i.test(ua) ? 'Linux' : null;
  return { device, os };
}

// real: touched, scrolled, stayed 10 seconds or opened two pages; suspicious: robots, data centres, too many visits; else a quick exit.
function qualityOf(row, many = false) {
  if (Number(row.crawler) || Number(row.webdriver) || row.network === 'datacenter' || many) return 'suspect';
  if (Number(row.taps) > 0 || Number(row.seconds) >= 10 || Number(row.pages) >= 2) return 'real';
  return 'quick';
}

async function start(req, body = {}) {
  if (isAdminViewer(req)) return { counted: false };
  const sid = String(body.sid || '');
  if (!SID.test(sid)) return { counted: false };
  const ua = String(req.headers?.['user-agent'] || '').slice(0, 400);
  const key = visitorKey(req);
  const existing = await queryOne('SELECT * FROM visit_sessions WHERE sid = ?', [sid]);
  if (existing) {
    if (existing.visitor_key !== key) return { counted: false };
    await query('UPDATE visit_sessions SET pages = pages + 1, last_seen_at = CURRENT_TIMESTAMP WHERE sid = ?', [sid]);
    return { counted: true };
  }
  const ip = req.ip || '';
  const [countries, near] = await Promise.all([geoip.peek([ip]).catch(() => ({})), geoRanges.lookup(ip).catch(() => ({}))]);
  const origin = (() => { try { return new URL(process.env.APP_URL || '').hostname; } catch (_) { return ''; } })();
  const info = sourceOf({ ...body, own: origin }, ua);
  const { device, os } = deviceOf(ua);
  const today = await queryOne("SELECT COUNT(*) AS n FROM visit_sessions WHERE visitor_key = ? AND started_at > CURRENT_TIMESTAMP - INTERVAL '1 day'", [key]);
  const row = {
    crawler: BOT.test(ua) ? 1 : 0, webdriver: body.wd ? 1 : 0, network: near.network || null, taps: 0, seconds: 0, pages: 1,
  };
  await query(`INSERT INTO visit_sessions (sid, visitor_key, source, is_paid, campaign, referrer_host, in_app, device, os, country, region, city, network,
      landing, webdriver, crawler, quality) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sid) DO NOTHING`,
  [sid, key, info.source, info.is_paid, info.campaign, info.referrer_host, info.in_app, device, os, countries[ip] || null,
    countries[ip] === 'SA' || !countries[ip] ? near.region || null : null, countries[ip] === 'SA' || !countries[ip] ? near.city || null : null,
    near.network || null, clip(body.landing, 120), row.webdriver, row.crawler, qualityOf(row, Number(today?.n) >= 30)]);
  return { counted: true };
}

async function beat(req, body = {}) {
  const sid = String(body.sid || '');
  if (isAdminViewer(req) || !SID.test(sid)) return { counted: false };
  const row = await queryOne('SELECT * FROM visit_sessions WHERE sid = ?', [sid]);
  if (!row || row.visitor_key !== visitorKey(req)) return { counted: false };
  const next = { ...row, seconds: Math.max(Number(row.seconds), num(body.seconds, 86400)), taps: Math.max(Number(row.taps), num(body.taps, 100000)), pages: Math.max(Number(row.pages), num(body.pages, 1000)) };
  const many = Number((await queryOne("SELECT COUNT(*) AS n FROM visit_sessions WHERE visitor_key = ? AND started_at > CURRENT_TIMESTAMP - INTERVAL '1 day'", [row.visitor_key]))?.n) > 30;
  await query('UPDATE visit_sessions SET seconds = ?, taps = ?, pages = ?, quality = ?, last_seen_at = CURRENT_TIMESTAMP WHERE sid = ?',
    [next.seconds, next.taps, next.pages, qualityOf(next, many), sid]);
  return { counted: true };
}

// The sign-up journey: opened the form, asked for the code (or could not, with the server's reason and never the number), finished.
const STAGES = { opened: 1, requested: 2, completed: 3 };
async function funnel(req, body = {}) {
  const sid = String(body.sid || '');
  if (isAdminViewer(req) || !SID.test(sid)) return { counted: false };
  const row = await queryOne('SELECT visitor_key FROM visit_sessions WHERE sid = ?', [sid]);
  if (!row || row.visitor_key !== visitorKey(req)) return { counted: false };
  if (body.stage === 'failed') {
    const message = clip(String(body.message || '').replace(/[0-9٠-٩+]{5,}/g, '#'), 160);
    await query('UPDATE visit_sessions SET signup_error = ?, last_seen_at = CURRENT_TIMESTAMP WHERE sid = ?', [message, sid]);
  } else if (STAGES[body.stage]) {
    await query('UPDATE visit_sessions SET signup_stage = GREATEST(signup_stage, ?), last_seen_at = CURRENT_TIMESTAMP WHERE sid = ?', [STAGES[body.stage], sid]);
  }
  return { counted: true };
}

// A failure while recording a visit never reaches the visitor, so it is remembered here and shown on the administration's page.
const failures = { count: 0, message: null, at: null };
const noteFailure = err => { failures.count += 1; failures.message = String(err?.message || err).slice(0, 200); failures.at = new Date().toISOString(); };

const GROUPS = {
  source: 'source', region: "COALESCE(region, 'غير معروف')", city: "COALESCE(city, 'غير معروف')", country: "COALESCE(country, '—')",
  campaign: "COALESCE(campaign, '—')", in_app: "COALESCE(in_app, '—')", device: 'device', network: "COALESCE(network, 'unknown')",
  hour: `TO_CHAR(${riyadhTime('started_at')}, 'HH24')`, day: `TO_CHAR(${riyadhTime('started_at')}, 'YYYY-MM-DD')`,
};

// The report: totals, the sign-up journey, and each grouping with the three classes, most real visitors first.
async function report({ days = 7, source = '' } = {}) {
  days = [1, 7, 30, 90].includes(Number(days)) ? Number(days) : 7;
  const where = "started_at >= CURRENT_TIMESTAMP - (? || ' days')::interval" + (source ? ' AND source = ?' : '');
  const params = source ? [String(days), String(source)] : [String(days)];
  const total = await queryOne(`SELECT COUNT(*) AS sessions, COUNT(DISTINCT visitor_key) AS visitors,
      COUNT(*) FILTER (WHERE quality = 'real') AS real, COUNT(*) FILTER (WHERE quality = 'quick') AS quick, COUNT(*) FILTER (WHERE quality = 'suspect') AS suspect,
      COUNT(*) FILTER (WHERE signup_stage >= 1) AS opened, COUNT(*) FILTER (WHERE signup_stage >= 2) AS requested, COUNT(*) FILTER (WHERE signup_stage >= 3) AS completed,
      COUNT(*) FILTER (WHERE signup_error IS NOT NULL) AS failed, COALESCE(ROUND(AVG(seconds) FILTER (WHERE quality = 'real')), 0) AS avg_seconds
    FROM visit_sessions WHERE ${where}`, params);
  const errors = await query(`SELECT signup_error AS message, COUNT(*) AS n FROM visit_sessions WHERE ${where} AND signup_error IS NOT NULL GROUP BY signup_error ORDER BY n DESC LIMIT 8`, params);
  const groups = {};
  for (const [name, expression] of Object.entries(GROUPS)) {
    const order = name === 'hour' || name === 'day' ? 'ORDER BY k' : 'ORDER BY real DESC, total DESC';
    groups[name] = (await query(`SELECT ${expression} AS k, COUNT(*) AS total, COUNT(*) FILTER (WHERE quality = 'real') AS real,
        COUNT(*) FILTER (WHERE quality = 'quick') AS quick, COUNT(*) FILTER (WHERE quality = 'suspect') AS suspect,
        COUNT(*) FILTER (WHERE signup_stage >= 3) AS signups
      FROM visit_sessions WHERE ${where} GROUP BY 1 ${order} LIMIT ${name === 'city' ? 25 : 60}`, params))
      .map(r => ({ key: r.k, total: Number(r.total), real: Number(r.real), quick: Number(r.quick), suspect: Number(r.suspect), signups: Number(r.signups) }));
  }
  // Every day of the period (Riyadh time), the empty ones as zeros, so a chart shows the quiet days too.
  const series = await query(`SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS k, COALESCE(c.total, 0) AS total, COALESCE(c.real, 0) AS real, COALESCE(c.quick, 0) AS quick,
      COALESCE(c.suspect, 0) AS suspect, COALESCE(c.signups, 0) AS signups
    FROM (SELECT g::date AS day FROM generate_series((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date - (?::int - 1), (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date, INTERVAL '1 day') g) d
    LEFT JOIN (SELECT ${riyadhDate('started_at')} AS day, COUNT(*) AS total, COUNT(*) FILTER (WHERE quality = 'real') AS real,
        COUNT(*) FILTER (WHERE quality = 'quick') AS quick, COUNT(*) FILTER (WHERE quality = 'suspect') AS suspect, COUNT(*) FILTER (WHERE signup_stage >= 3) AS signups
      FROM visit_sessions WHERE ${where} GROUP BY 1) c ON c.day = d.day ORDER BY d.day`, [days, ...params]);
  // The latest visits, each with its date and time: what a person can read line by line (no address and no identity).
  const recent = await query(`SELECT started_at, source, is_paid, campaign, region, city, country, device, os, network, quality, pages, seconds, signup_stage
    FROM visit_sessions WHERE ${where} ORDER BY started_at DESC LIMIT 50`, params);
  // The site's own daily visitor counter (older than this tracking): the history that exists before the first tracked visit.
  const counter = new Map((await query("SELECT TO_CHAR(day, 'YYYY-MM-DD') AS k, visitors FROM visit_days WHERE day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date - (?::int - 1)", [days]).catch(() => [])).map(r => [r.k, Number(r.visitors)]));
  const sources = (await query(`SELECT DISTINCT source FROM visit_sessions WHERE started_at >= CURRENT_TIMESTAMP - (? || ' days')::interval ORDER BY source LIMIT 60`, [String(days)])).map(r => r.source);
  const n = key => Number(total?.[key]) || 0;
  return {
    days, source: source || '', sources,
    totals: { sessions: n('sessions'), visitors: n('visitors'), real: n('real'), quick: n('quick'), suspect: n('suspect'), avg_seconds: n('avg_seconds') },
    funnel: { opened: n('opened'), requested: n('requested'), completed: n('completed'), failed: n('failed'), errors: errors.map(e => ({ message: e.message, n: Number(e.n) })) },
    timeline: series.map(r => ({ key: r.k, total: Number(r.total), real: Number(r.real), quick: Number(r.quick), suspect: Number(r.suspect), signups: Number(r.signups) })),
    daily_counter: series.map(r => ({ key: r.k, total: counter.get(r.k) || 0, real: 0, quick: 0, suspect: 0, signups: 0 })),
    problems: { count: failures.count, last_message: failures.message, last_at: failures.at },
    recent: recent.map(r => ({ ...r, is_paid: Number(r.is_paid), pages: Number(r.pages), seconds: Number(r.seconds), signup_stage: Number(r.signup_stage) })),
    groups,
  };
}

// A year and a month of visits is kept.
const purge = () => query("DELETE FROM visit_sessions WHERE started_at < CURRENT_TIMESTAMP - INTERVAL '13 months'").catch(() => {});
function startJobs() {
  if (process.env.NODE_ENV === 'test') return;
  setInterval(purge, 24 * 3600 * 1000).unref();
  geoRanges.start();
  geoip.warm(); // the country database is in memory before the first visitor needs it
}

module.exports = { noteFailure, start, beat, funnel, report, sourceOf, deviceOf, qualityOf, inAppOf, purge, startJobs, visitorKey };
