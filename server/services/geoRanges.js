const readline = require('readline');
const zlib = require('zlib');
const net = require('net');
const { Readable } = require('stream');
const { query, queryOne, transaction } = require('../config/database');
const logger = require('../utils/logger');

// AYK-548: where a visitor is, and on what kind of network, from the free DB-IP "Lite" databases (CC BY 4.0, credited on
// the visitors page). Once a month the Saudi city ranges and the ranges of telecom companies and data centres are read
// (streamed, never held whole) into two small tables; an address is looked up in them here and is never sent to anyone
// and never stored. Any failure only leaves the place or the network unknown.

// An address as a decimal number (IPv4 and IPv6 alike), so a range is two numbers and a lookup is one indexed read.
function ipToNumber(raw) {
  const ip = String(raw || '').trim().replace(/^::ffff:/i, '').replace(/%.*$/, '');
  if (net.isIPv4(ip)) return ip.split('.').reduce((total, part) => total * 256n + BigInt(Number(part)), 0n);
  if (!net.isIPv6(ip)) return null;
  let [head, tail = ''] = ip.split('::');
  const tailHasV4 = tail.includes('.') || (!ip.includes('::') && head.includes('.'));
  const expandV4 = text => text.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`);
  if (tailHasV4) { if (ip.includes('::')) tail = expandV4(tail); else head = expandV4(head); }
  const headParts = head ? head.split(':') : [];
  const tailParts = ip.includes('::') && tail ? tail.split(':') : [];
  const missing = 8 - headParts.length - tailParts.length;
  const parts = ip.includes('::') ? [...headParts, ...Array(Math.max(0, missing)).fill('0'), ...tailParts] : headParts;
  if (parts.length !== 8) return null;
  return parts.reduce((total, part) => total * 65536n + BigInt(parseInt(part || '0', 16)), 0n);
}

const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd]|fe80)/i;

// Names DB-IP writes, in the language of the administration.
const REGIONS = {
  'riyadh region': 'منطقة الرياض', 'ar riyāḑ': 'منطقة الرياض', 'mecca region': 'منطقة مكة المكرمة', makkah: 'منطقة مكة المكرمة',
  'eastern province': 'المنطقة الشرقية', 'medina region': 'منطقة المدينة المنورة', "'asir region": 'منطقة عسير', 'al-qassim region': 'منطقة القصيم',
  'tabuk region': 'منطقة تبوك', 'al jouf': 'منطقة الجوف', 'al jawf region': 'منطقة الجوف', 'jazan region': 'منطقة جازان', "ha'il region": 'منطقة حائل',
  'najran region': 'منطقة نجران', 'al bahah region': 'منطقة الباحة', 'northern borders region': 'منطقة الحدود الشمالية',
};
const CITIES = {
  riyadh: 'الرياض', jeddah: 'جدة', 'ad dir‘īyah': 'الدرعية', dammam: 'الدمام', mecca: 'مكة المكرمة', khobar: 'الخبر', jubail: 'الجبيل', 'al jubaylah': 'الجبيل',
  medina: 'المدينة المنورة', dhahran: 'الظهران', 'khamis mushait': 'خميس مشيط', "ta'if": 'الطائف', tabuk: 'تبوك', 'abhā': 'أبها', buraidah: 'بريدة', "ha'il": 'حائل',
  hofuf: 'الهفوف', yanbu: 'ينبع', 'al kharj': 'الخرج', najran: 'نجران', sakakah: 'سكاكا', gazan: 'جازان', arar: 'عرعر', 'al mubarraz': 'المبرز', unaizah: 'عنيزة',
  'hafar al-batin': 'حفر الباطن', 'al bahah': 'الباحة', thuwal: 'ثول', 'rābigh': 'رابغ', umluj: 'أملج', 'al-qatif': 'القطيف', qatif: 'القطيف', 'al khafji': 'الخفجي',
};
const regionName = value => REGIONS[String(value || '').toLowerCase().trim()] || (value ? String(value) : null);
const cityName = value => {
  const text = String(value || '').trim();
  if (!text) return null;
  return CITIES[text.toLowerCase()] || CITIES[text.replace(/\s*\(.*\)\s*$/, '').toLowerCase()] || text; // «Riyadh (Al Olaya)» is Riyadh
};

// Networks that are not people at home: data centres, clouds and the ad platforms' review robots; and the telecom companies.
// (Akamai, Cloudflare and Fastly are left out on purpose: iCloud Private Relay and WARP leave through them, so real people on an iPhone would be called suspicious.)
const DATACENTER = /amazon|aws|google (cloud|llc)|digitalocean|hetzner|ovh|microsoft|azure|alibaba|tencent|bytedance|oracle|linode|vultr|contabo|leaseweb|choopa|m247|datacamp|colocrossing|hostinger|namecheap|godaddy|ionos|scaleway|stackpath|hosting|hostcenter|firstcolo|fstcloud|data ?cent(er|re)|colocation|\bvps\b/i;
const OPERATOR = /saudi telecom|mobile telecommunication company saudi|zain saudi|etihad salam|integrated telecom|sky ?band|go telecom|virgin mobile|lebara|mobily/i;
const kindOf = org => (OPERATOR.test(org) ? 'operator' : DATACENTER.test(org) ? 'datacenter' : null);

// DB-IP lines: ip_start,ip_end,continent,country,stateprov,city,lat,lon (fields may be quoted).
function splitCsv(line) {
  const out = []; let current = ''; let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') { if (quoted && line[i + 1] === '"') { current += '"'; i += 1; } else quoted = !quoted; }
    else if (char === ',' && !quoted) { out.push(current); current = ''; } else current += char;
  }
  out.push(current);
  return out;
}

async function readLines(stream, onLine) {
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) if (line) onLine(line);
}

// Both readers take a stream of CSV text, so a test (and the monthly job) feed them the same way.
async function readCities(stream) {
  const rows = [];
  await readLines(stream, line => {
    const f = splitCsv(line);
    if (f[3] !== 'SA') return;
    const from = ipToNumber(f[0]); const to = ipToNumber(f[1]);
    if (from === null || to === null) return;
    rows.push([from.toString(), to.toString(), regionName(f[4]), cityName(f[5])]);
  });
  return rows;
}
async function readAsns(stream) {
  const rows = [];
  await readLines(stream, line => {
    const f = splitCsv(line);
    const kind = kindOf(f[3] || '');
    if (!kind) return;
    const from = ipToNumber(f[0]); const to = ipToNumber(f[1]);
    if (from === null || to === null) return;
    rows.push([from.toString(), to.toString(), Number(f[2]) || null, String(f[3]).slice(0, 100), kind]);
  });
  return rows;
}

async function replaceAll(table, columns, rows) {
  await transaction(async connection => {
    await connection.query(`DELETE FROM ${table}`);
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500);
      await connection.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${batch.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ')}`, batch.flat());
    }
  });
}

const monthName = (offset = 0) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset); return d.toISOString().slice(0, 7); };
async function open(kind) {
  for (const month of [monthName(), monthName(-1)]) {
    const response = await fetch(`https://download.db-ip.com/free/dbip-${kind}-lite-${month}.csv.gz`, { signal: AbortSignal.timeout(20 * 60 * 1000) });
    if (response.ok && response.body) return Readable.fromWeb(response.body).pipe(zlib.createGunzip());
  }
  throw new Error(`DB-IP ${kind} database not available`);
}

let running = null;
// Reads both databases and replaces the two tables. Keeps the old rows when anything fails.
function refresh() {
  running = running || (async () => {
    const started = Date.now();
    const cities = await readCities(await open('city'));
    if (cities.length) await replaceAll('geo_city_sa', ['ip_from', 'ip_to', 'region', 'city'], cities);
    const asns = await readAsns(await open('asn'));
    if (asns.length) await replaceAll('geo_asn_flag', ['ip_from', 'ip_to', 'asn', 'org', 'kind'], asns);
    logger.info(`Visitor geography refreshed: ${cities.length} Saudi city ranges, ${asns.length} network ranges, ${Math.round((Date.now() - started) / 1000)} s`);
  })().catch(err => logger.warn('Visitor geography refresh failed:', err.message)).finally(() => { running = null; });
  return running;
}

async function isStale() {
  const row = await queryOne('SELECT MAX(loaded_at) AS at, COUNT(*) AS n FROM geo_city_sa').catch(() => null);
  if (!row || !Number(row.n)) return true;
  return Date.now() - new Date(row.at).getTime() > 32 * 24 * 3600 * 1000;
}

// Checked a minute after start and then daily; the job runs in one server copy only.
function start() {
  if (process.env.NODE_ENV === 'test' || process.env.GEOIP_DISABLE === '1') return;
  const check = () => isStale().then(stale => stale && refresh()).catch(() => {});
  setTimeout(check, 60 * 1000).unref();
  setInterval(check, 24 * 3600 * 1000).unref();
}

const cache = new Map();
// { region, city, network } for an address; null parts when unknown. Private and invalid addresses are unknown.
async function lookup(raw) {
  const ip = String(raw || '').replace(/^::ffff:/i, '');
  const number = PRIVATE.test(ip) ? null : ipToNumber(ip);
  if (number === null) return { region: null, city: null, network: null };
  if (cache.has(ip)) return cache.get(ip);
  const value = number.toString();
  const [city, network] = await Promise.all([
    queryOne('SELECT region, city, ip_to FROM geo_city_sa WHERE ip_from <= ?::numeric ORDER BY ip_from DESC LIMIT 1', [value]).catch(() => null),
    queryOne('SELECT kind, ip_to FROM geo_asn_flag WHERE ip_from <= ?::numeric ORDER BY ip_from DESC LIMIT 1', [value]).catch(() => null),
  ]);
  const inside = row => row && BigInt(String(row.ip_to).split('.')[0]) >= number;
  const result = { region: inside(city) ? city.region : null, city: inside(city) ? city.city : null, network: inside(network) ? network.kind : null };
  if (cache.size > 2000) cache.clear();
  cache.set(ip, result);
  return result;
}
const forget = () => cache.clear();

module.exports = { ipToNumber, readCities, readAsns, replaceAll, refresh, start, lookup, forget, regionName, cityName, kindOf, isStale, splitCsv };
