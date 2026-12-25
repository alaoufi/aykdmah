// Search-engine pages (AYK-032). The public pages of the single-page app are served
// with their own title, description, canonical link, structured data (JSON-LD) and a
// readable text block, so Google can index each service and category without running
// JavaScript. React replaces the text block when it starts, so visitors see the app.
const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const { query } = require('../config/database');
const Category = require('../models/Category');
const Service = require('../models/Service');
const { providerName } = require('../utils/providerName');

// AYK-428: the site's main address, from SITE_URL (deploy/docker-compose.yml). Canonical links and
// the sitemap follow it, so moving to aykdmh.sa (AYK-425) is one setting.
const SITE = (() => { try { return new URL(process.env.SITE_URL || 'https://aykdmh.sa').origin; } catch (_) { return 'https://aykdmh.sa'; } })();
const NAME = 'أي خدمة';
// AYK-569 (the owner: «الاهتمام بالنشر على المتصفحات وباللغات المدرجة … جلب عملاء وفنيين بلغاتهم»): every public page has a copy
// in each language of the site at the same address with «?lang=xx» (Arabic has none), with its own title, description and text,
// and links to the others (hreflang), so a search in Urdu, English or Amharic can land on the page in that language. The words
// come from the server texts (utils/i18n.js, «نصوص الموقع»); the names of professions, services and cities from their translations.
const { translate } = require('../utils/i18n');
const LANGS = ['ar', 'en', 'ur', 'bn', 'hi', 'ml', 'fil', 'id', 'ne', 'am', 'tr'];
const RTL = new Set(['ar', 'ur']);
const LOCALE = { ar: 'ar_SA', en: 'en_US', ur: 'ur_PK', hi: 'hi_IN', bn: 'bn_BD', ml: 'ml_IN', fil: 'fil_PH', id: 'id_ID', ne: 'ne_NP', am: 'am_ET', tr: 'tr_TR' };
const langOf = value => (LANGS.includes(String(value || '').toLowerCase()) ? String(value).toLowerCase() : 'ar');
const withLang = (href, lang) => (lang === 'ar' || !String(href).startsWith('/') ? href : `${href}${href.includes('?') ? '&' : '?'}lang=${lang}`);
// The name of a profession, service, city or region in the reader's language (its translation, or Arabic).
const named = (row, lang, field = 'name_ar') => {
  if (!row) return '';
  if (lang === 'ar') return row[field] || '';
  let map = row.name_translations;
  if (typeof map === 'string') { try { map = JSON.parse(map); } catch (_) { map = null; } }
  return (map && typeof map[lang] === 'string' && map[lang].trim()) || (lang !== 'ar' && row.name_en) || row[field] || '';
};
// A sentence of the page in the reader's language, with the site's name in it.
const say = (lang, key, vars = {}) => translate(lang, key, { brand: translate(lang, 'seo_brand'), ...vars });
const sep = lang => (lang === 'ar' ? '، ' : RTL.has(lang) ? '، ' : ', ');
const CACHE_MS = 5 * 60 * 1000;
const indexCandidates = () => [process.env.SEO_INDEX_HTML, '/srv/site/current/index.html', path.join(env.PATHS.CLIENT_DIST || '', 'index.html')].filter(Boolean);

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON-LD sits in a <script>; "<" is escaped so text can never close the tag.
const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

let shell = { html: null, at: 0 };
function indexHtml() {
  if (shell.html && Date.now() - shell.at < 30000) return shell.html;
  for (const file of indexCandidates()) {
    try { shell = { html: fs.readFileSync(file, 'utf8'), at: Date.now() }; return shell.html; } catch (_) { /* next */ }
  }
  return null;
}

// The words people search with for each profession (AYK-239): the person they look for and
// other common phrasings, used in titles, descriptions and the readable text.
const SEARCH_WORDS = {
  electrical: { person: 'كهربائي', alt: ['فني كهرباء', 'معلم كهرباء', 'تمديدات كهربائية', 'تصليح كهرباء المنازل'] },
  plumbing: { person: 'سباك', alt: ['فني سباكة', 'معلم سباكة', 'كشف تسربات المياه', 'تسليك مجاري'] },
  'ac-cooling': { person: 'فني تكييف', alt: ['تصليح مكيفات', 'صيانة مكيفات', 'تنظيف مكيفات', 'تركيب مكيفات سبليت'] },
  cleaning: { person: 'شركة تنظيف', alt: ['تنظيف منازل', 'تنظيف فلل وشقق', 'تنظيف خزانات', 'تنظيف كنب وسجاد'] },
  moving: { person: 'نقل عفش', alt: ['شركة نقل أثاث', 'فك وتركيب أثاث', 'نقل عفش مع التغليف', 'دينا نقل'] },
  'paint-decor': { person: 'دهان', alt: ['معلم دهانات', 'فني ديكور', 'ورق جدران', 'جبس بورد'] },
  gardens: { person: 'منسق حدائق', alt: ['تنسيق حدائق', 'زراعة نجيل', 'صيانة حدائق', 'شبكات ري'] },
  'home-maintenance': { person: 'فني صيانة منازل', alt: ['صيانة منزلية', 'معلم صيانة عامة', 'تصليح أبواب ونوافذ', 'صيانة شقق وفلل'] },
};
const wordsFor = category => SEARCH_WORDS[category.slug] || { person: category.name_ar, alt: [] };
const MIN_CITY_DISTRICTS = 3;
// «1-riyadh»: the id keeps it unique, the name keeps it readable.
const citySlug = city => `${city.id}-${String(city.name_en || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'city'}`;

let catalog = { data: null, at: 0 };
// AYK-537 (the owner: «صفحة الإقلاع تتأخر»): the home page is built from this catalog. It used to be read again, and waited for,
// every five minutes by whichever visitor came first (and by each server copy after a start). Now an old copy is answered at once
// and renewed in the background, and every copy loads it at start, so nobody waits for the database on the way in.
let renewing = null;
function renewCatalog() {
  if (!renewing) renewing = loadCatalogNow().finally(() => { renewing = null; });
  return renewing;
}
async function loadCatalog() {
  if (catalog.data) {
    if (Date.now() - catalog.at >= CACHE_MS) renewCatalog().catch(() => {});
    return catalog.data;
  }
  return renewCatalog();
}
const warm = () => renewCatalog().catch(() => null);

async function loadCatalogNow() {
  const [categories, services, regions, cities, districts, settings, served] = await Promise.all([
    Category.findAll(true), Service.findAll({ activeOnly: true }),
    query('SELECT id, name_ar, name_translations FROM regions ORDER BY id').catch(() => []),
    query(`SELECT c.id, c.name_ar, c.name_en, c.name_translations, COALESCE(c.region_id, g.region_id) AS region_id
      FROM cities c LEFT JOIN governorates g ON g.id = c.governorate_id WHERE c.is_active = 1`).catch(() => []),
    query('SELECT city_id, name_ar, name_translations FROM districts WHERE is_active = 1 ORDER BY id').catch(() => []),
    query(`SELECT setting_key, setting_value FROM settings WHERE setting_key IN ('google_site_verification', 'bing_site_verification', 'google_play_url', 'app_store_url')`).catch(() => []),
    // AYK-570: the professions each city really has: a visible provider of that profession works there (their own city,
    // the city they cover, or a neighbourhood they cover).
    query(`SELECT DISTINCT cat.id AS category_id, cov.city_id
      FROM users u JOIN provider_profiles pp ON pp.user_id = u.id
      CROSS JOIN LATERAL (SELECT COALESCE(pp.coverage_city_id, u.city_id) AS city_id
        UNION SELECT d.city_id FROM provider_coverage_districts pcd JOIN districts d ON d.id = pcd.district_id WHERE pcd.user_id = u.id) cov
      JOIN categories cat ON cat.id = pp.category_id
        OR EXISTS (SELECT 1 FROM services sv WHERE sv.category_id = cat.id AND pp.service_ids @> to_jsonb(sv.id))
      WHERE u.role = 'provider' AND u.is_active = 1 AND u.is_blocked = 0 AND u.deleted_at IS NULL AND u.hidden_at IS NULL
        AND cov.city_id IS NOT NULL`).catch(() => []),
  ]);
  const regionName = name => String(name).replace(/^(منطقة|المنطقة)\s+/, '').replace(/^ال(شرقية)$/, 'المنطقة الشرقية');
  const byCity = new Map();
  for (const d of districts) { if (!byCity.has(Number(d.city_id))) byCity.set(Number(d.city_id), []); byCity.get(Number(d.city_id)).push(d); }
  const regionById = new Map(regions.map(r => [Number(r.id), { ...r, name_ar: regionName(r.name_ar) }]));
  // The cities with their own neighbourhoods, biggest first: those get their own pages.
  const cityRows = cities.map(c => ({ ...c, slug: citySlug(c), regionRow: regionById.get(Number(c.region_id)) || null, region: regionById.get(Number(c.region_id))?.name_ar || '', districtRows: byCity.get(Number(c.id)) || [], districts: (byCity.get(Number(c.id)) || []).map(d => d.name_ar) }))
    .filter(c => c.districts.length >= MIN_CITY_DISTRICTS)
    .sort((a, b) => b.districts.length - a.districts.length || a.id - b.id);
  const setting = key => String(settings.find(row => row.setting_key === key)?.setting_value || '').replace(/^"|"$/g, '').trim();
  const data = {
    categories, services, cities: cityRows,
    covered: new Set(served.map(row => `${Number(row.category_id)}:${Number(row.city_id)}`)),
    regions: regions.map(r => regionName(r.name_ar)),
    regionRows: [...regionById.values()],
    verification: { google: setting('google_site_verification'), bing: setting('bing_site_verification') },
    sameAs: ['google_play_url', 'app_store_url'].map(setting).filter(url => /^https:\/\//.test(url)),
  };
  catalog = { data, at: Date.now() };
  return data;
}

const ORG = { '@type': 'Organization', name: NAME, alternateName: 'Ay Khidma', url: SITE, logo: `${SITE}/icons/android-chrome-512x512.png`,
  parentOrganization: { '@type': 'Organization', name: 'تربح', url: 'https://trbhh.sa' } };
const breadcrumbs = (items, lang = 'ar') => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, item: `${SITE}${withLang(item.path, lang)}` })) });
const link = (href, text, lang = 'ar') => `<a href="${esc(withLang(href, lang))}">${esc(text)}</a>`;
const list = items => `<ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
// The profession as people search for it: in Arabic the words they type (SEARCH_WORDS), elsewhere its translated name.
const wordsIn = (category, lang) => (lang === 'ar' ? wordsFor(category) : { person: named(category, lang), alt: [] });
const brandIn = lang => say(lang, 'seo_brand');
// AYK-570 (the owner: «نعم» to keeping only the cities with providers): a profession-in-a-city page is offered to search engines
// only when a provider of that profession works in that city. The others still open for a visitor, kept out of search
// (noindex, not in the sitemap, not linked): thousands of near-empty pages make search engines rank the whole site lower.
const isCovered = (data, category, city) => Boolean(data.covered?.has(`${Number(category.id)}:${Number(city.id)}`));
const coveredCities = (data, category) => (data.cities || []).filter(city => isCovered(data, category, city));

function homePage(data, lang = 'ar') {
  const { categories, services, regionRows = [], cities = [] } = data;
  const byCategory = categories.map(c => `<h2>${link(`/services/category/${c.slug}`, `${c.icon || ''} ${named(c, lang)}`, lang)}</h2>`
    + list(services.filter(s => Number(s.category_id) === Number(c.id)).map(s => link(`/services/${s.id}`, named(s, lang), lang))));
  return {
    title: say(lang, 'seo_home_title'),
    description: say(lang, 'seo_home_desc'),
    path: '/',
    keywords: [...categories.flatMap(c => [wordsIn(c, lang).person, named(c, lang), ...wordsIn(c, lang).alt]), ...services.map(s => named(s, lang))],
    ld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: brandIn(lang), alternateName: [NAME, 'Ay Khidma'], url: SITE, inLanguage: lang },
      { '@context': 'https://schema.org', ...ORG }],
    body: `<h1>${esc(say(lang, 'seo_home_h1'))}</h1>
<p>${esc(say(lang, 'seo_home_intro'))} ${esc(regionRows.map(r => named(r, lang)).join(sep(lang)))}.</p>
<p>${esc(say(lang, 'seo_home_join'))} ${link('/register?role=provider', say(lang, 'seo_link_join'), lang)}</p>
${byCategory.join('\n')}
${cities.some(city => categories.some(c => isCovered(data, c, city))) ? `<h2>${esc(say(lang, 'seo_home_cities'))}</h2>${cities.filter(city => categories.some(c => isCovered(data, c, city))).slice(0, 12).map(city => `<h3>${esc(named(city, lang))}</h3>${list(categories.filter(c => isCovered(data, c, city)).map(c => link(`/services/category/${c.slug}/${city.slug}`, say(lang, 'seo_in_city', { what: wordsIn(c, lang).person, city: named(city, lang) }), lang)))}`).join('\n')}` : ''}
<p>${link('/services', say(lang, 'seo_link_services'), lang)} · ${link('/providers/map', say(lang, 'seo_link_map'), lang)} · ${link('/guide', say(lang, 'seo_link_guide'), lang)} · ${link('/register?role=provider', say(lang, 'seo_link_join'), lang)}</p>`,
  };
}

function servicesPage({ categories, services }, lang = 'ar') {
  return {
    title: say(lang, 'seo_services_title'),
    description: say(lang, 'seo_services_desc', { list: services.slice(0, 12).map(s => named(s, lang)).join(sep(lang)) }),
    path: '/services',
    keywords: [...categories.map(c => named(c, lang)), ...services.map(s => named(s, lang))],
    ld: [breadcrumbs([{ name: brandIn(lang), path: '/' }, { name: say(lang, 'seo_services_h1'), path: '/services' }], lang)],
    body: `<h1>${esc(say(lang, 'seo_services_h1'))}</h1>${categories.map(c => `<h2>${link(`/services/category/${c.slug}`, named(c, lang), lang)}</h2>`
      + list(services.filter(s => Number(s.category_id) === Number(c.id)).map(s => link(`/services/${s.id}`, named(s, lang), lang)))).join('\n')}`,
  };
}

function categoryPage(data, slug, lang = 'ar') {
  const { categories, services } = data;
  const category = categories.find(c => c.slug === slug);
  if (!category) return null;
  const items = services.filter(s => Number(s.category_id) === Number(category.id));
  const path = `/services/category/${category.slug}`;
  const words = wordsIn(category, lang);
  const name = named(category, lang);
  const topCities = coveredCities(data, category).slice(0, 30);
  const who = lang === 'ar' ? `${words.person}${words.alt.length ? ` و${words.alt.slice(0, 2).join(' و')}` : ''}` : name;
  return {
    title: lang === 'ar' ? `${words.person} في السعودية | ${category.name_ar} — اطلب عروض أسعار | ${NAME}` : say(lang, 'seo_category_title', { name }),
    description: say(lang, 'seo_category_desc', { name: who, list: items.slice(0, 6).map(s => named(s, lang)).join(sep(lang)), cities: (topCities.length ? topCities : (data.cities || [])).slice(0, 5).map(c => named(c, lang)).join(sep(lang)) }),
    path,
    keywords: [words.person, name, ...words.alt, ...items.map(s => named(s, lang)), ...topCities.slice(0, 10).map(c => say(lang, 'seo_in_city', { what: words.person, city: named(c, lang) }))],
    ld: [breadcrumbs([{ name: brandIn(lang), path: '/' }, { name: say(lang, 'seo_services_h1'), path: '/services' }, { name, path }], lang),
      { '@context': 'https://schema.org', '@type': 'ItemList', name,
        itemListElement: items.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}${withLang(`/services/${s.id}`, lang)}`, name: named(s, lang) })) }],
    body: `<h1>${esc(lang === 'ar' ? `${words.person} و${category.name_ar} في جميع مناطق السعودية` : say(lang, 'seo_category_h1', { name }))}</h1>
<p>${esc(say(lang, 'seo_category_intro', { name: lang === 'ar' ? [words.person, ...words.alt].join(' أو ') : name }))}</p>
${list(items.map(s => link(`/services/${s.id}`, named(s, lang), lang)))}
${topCities.length ? `<h2>${esc(say(lang, 'seo_by_city', { name: words.person }))}</h2>${list(topCities.map(c => link(`${path}/${c.slug}`, say(lang, 'seo_in_city', { what: words.person, city: named(c, lang) }), lang)))}` : ''}`,
  };
}

// One page per profession and city (AYK-239): «سباك في الرياض», with the city's own
// neighbourhoods and the same profession in the nearby cities.
function cityCategoryPage(data, slug, cityPart, lang = 'ar') {
  const { categories, services, cities } = data;
  const category = categories.find(c => c.slug === slug);
  const cityId = Number(String(cityPart).split('-')[0]);
  const city = cities.find(c => Number(c.id) === cityId);
  if (!category || !city) return null;
  const words = wordsIn(category, lang);
  const name = named(category, lang);
  const cityName = named(city, lang);
  const items = services.filter(s => Number(s.category_id) === Number(category.id));
  const base = `/services/category/${category.slug}`;
  const path = `${base}/${city.slug}`;
  const nearby = cities.filter(c => c.id !== city.id && c.region === city.region && isCovered(data, category, c)).slice(0, 8);
  const others = categories.filter(c => c.id !== category.id && isCovered(data, c, city)).slice(0, 8);
  const districts = (city.districtRows || []).map(d => named(d, lang));
  const inCity = what => say(lang, 'seo_in_city', { what, city: cityName });
  return {
    title: lang === 'ar'
      ? `${words.person} في ${city.name_ar} | ${[words.alt[0], words.alt[2]].filter(Boolean).join(' و') || category.name_ar} — ${NAME}`
      : `${inCity(name)} | ${brandIn(lang)}`,
    description: say(lang, 'seo_city_desc', { name: words.person, city: cityName, districts: districts.slice(0, 8).join(sep(lang)) }),
    path, noindex: !isCovered(data, category, city),
    keywords: [...[words.person, ...words.alt, name].map(inCity), ...items.map(s => inCity(named(s, lang))), ...districts.slice(0, 8).map(d => `${words.person} ${d}`)],
    ld: [breadcrumbs([{ name: brandIn(lang), path: '/' }, { name, path: base }, { name: inCity(words.person), path }], lang),
      { '@context': 'https://schema.org', '@type': 'Service', name: inCity(words.person), serviceType: name,
        provider: ORG, url: `${SITE}${withLang(path, lang)}`, availableLanguage: LANGS,
        areaServed: { '@type': 'City', name: cityName, containedInPlace: { '@type': 'Country', name: say(lang, 'seo_country') } } }],
    body: `<h1>${esc(inCity(words.person))}</h1>
<p>${esc(say(lang, 'seo_city_intro', { name: lang === 'ar' ? [words.person, ...words.alt].join(' أو ') : name, city: city.regionRow && lang === 'ar' ? `${city.name_ar} (${city.region})` : cityName }))}</p>
${items.length ? `<h2>${esc(inCity(name))}</h2>${list(items.map(s => link(`/services/${s.id}`, inCity(named(s, lang)), lang)))}` : ''}
<h2>${esc(say(lang, 'seo_city_districts', { city: cityName }))}</h2><p>${esc(districts.slice(0, 40).join(sep(lang)))}</p>
${nearby.length ? `<h2>${esc(say(lang, 'seo_city_nearby', { name: words.person }))}</h2>${list(nearby.map(c => link(`${base}/${c.slug}`, say(lang, 'seo_in_city', { what: words.person, city: named(c, lang) }), lang)))}` : ''}
${others.length ? `<h2>${esc(say(lang, 'seo_city_others', { city: cityName }))}</h2>${list(others.map(c => link(`/services/category/${c.slug}/${city.slug}`, inCity(wordsIn(c, lang).person), lang)))}` : ''}
<p>${link('/requests/new', say(lang, 'seo_request_now', { what: inCity(words.person) }), lang)}</p>`,
  };
}

function servicePage({ services, regionRows = [] }, id, lang = 'ar') {
  const service = services.find(s => String(s.id) === String(id));
  if (!service) return null;
  const path = `/services/${service.id}`;
  const related = services.filter(s => s.category_id === service.category_id && s.id !== service.id).slice(0, 8);
  const name = named(service, lang);
  let descriptions = service.description_translations;
  if (typeof descriptions === 'string') { try { descriptions = JSON.parse(descriptions); } catch (_) { descriptions = null; } }
  const description = (lang === 'ar' ? service.description : descriptions?.[lang]) || '';
  const regions = regionRows.map(r => named(r, lang));
  return {
    title: say(lang, 'seo_service_title', { name }),
    description: say(lang, 'seo_service_desc', { name }),
    path,
    keywords: [name, say(lang, 'seo_in_city', { what: name, city: say(lang, 'seo_country') }), service.category_name, ...related.map(s => named(s, lang)), ...regions.slice(0, 6).map(r => `${name} ${r}`)].filter(Boolean),
    ld: [breadcrumbs([{ name: brandIn(lang), path: '/' }, { name: service.category_name || say(lang, 'seo_services_h1'), path: service.category_slug ? `/services/category/${service.category_slug}` : '/services' }, { name, path }], lang),
      { '@context': 'https://schema.org', '@type': 'Service', name, serviceType: name,
        category: service.category_name || undefined, provider: ORG, url: `${SITE}${withLang(path, lang)}`,
        areaServed: { '@type': 'Country', name: say(lang, 'seo_country') }, availableLanguage: LANGS }],
    body: `<h1>${esc(name)}</h1>
${description ? `<p>${esc(description)}</p>` : ''}
<p>${esc(say(lang, 'seo_service_intro', { name }))}</p>
<h2>${esc(say(lang, 'seo_regions'))}</h2><p>${esc(regions.join(sep(lang)))}</p>
${related.length ? `<h2>${esc(say(lang, 'seo_related'))}</h2>${list(related.map(s => link(`/services/${s.id}`, named(s, lang), lang)))}` : ''}
<p>${link('/requests/new', say(lang, 'seo_request_now', { what: name }), lang)}</p>`,
  };
}

const STATIC = {
  '/guide': { title: 'seo_guide_title', description: 'seo_guide_desc', h1: 'seo_link_guide' },
  '/providers/map': { title: 'seo_map_title', description: 'seo_map_desc', h1: 'seo_link_map' },
  '/privacy': { title: 'seo_privacy_title', description: 'seo_privacy_title', h1: 'seo_privacy_title' },
  '/terms': { title: 'seo_terms_title', description: 'seo_terms_title', h1: 'seo_terms_title' },
};

// Search Console / Bing ownership tags and the store links (AYK-239), on every page.
function withSite(page, data) {
  if (!page) return page;
  const ld = (page.ld || []).map(item => (item['@type'] === 'Organization' && data.sameAs?.length ? { ...item, sameAs: data.sameAs } : item));
  return { ...page, ld, verification: data.verification };
}

// A provider's public page (AYK-312), the link a provider shares on WhatsApp and elsewhere. Only
// what the page already shows to guests: the name, profession, city and rating. Link previews read
// the title and description; the page is not offered to search engines (noindex, not in the sitemap).
async function providerPage(id) {
  const policy = await require('../middleware/verificationPolicy').marketplacePolicy();
  if (!policy.allow_guest_browsing) return null;
  const row = (await query(`SELECT u.id, u.full_name, pp.business_name, pp.rating_avg, pp.rating_count,
      c.name_ar AS city_name, cat.name_ar AS category_name
    FROM users u JOIN provider_profiles pp ON pp.user_id = u.id
    LEFT JOIN cities c ON c.id = u.city_id LEFT JOIN categories cat ON cat.id = pp.category_id
    WHERE u.id = ? AND u.role = 'provider' AND u.deleted_at IS NULL AND u.is_active = 1 AND u.is_blocked = 0 AND u.hidden_at IS NULL`, [id]))[0];
  if (!row) return null;
  const name = providerName(row) || 'مقدم خدمة';
  const what = [row.category_name, row.city_name].filter(Boolean).join(' — ');
  const count = Number(row.rating_count) || 0;
  const rating = count ? `⭐ ${Number(row.rating_avg || 0).toFixed(1)} (${count} تقييم)` : '';
  const path = `/providers/${row.id}`;
  return {
    title: `${name}${row.category_name ? ` — ${row.category_name}` : ''} | ${NAME}`,
    description: [what, rating, `تواصل معه مباشرة بالمحادثة والمكالمة في ${NAME}، أو أضفه إلى «دليلي».`].filter(Boolean).join(' · '),
    path, noindex: true,
    ld: [breadcrumbs([{ name: NAME, path: '/' }, { name, path }])],
    body: `<h1>${esc(name)}</h1>${what ? `<p>${esc(what)}</p>` : ''}${rating ? `<p>${esc(rating)}</p>` : ''}<p>${link(path, `افتح صفحة ${name} في ${NAME}`)}</p>`,
  };
}

// Returns { status, page } for a public path, or null when the path is not one of them.
async function pageFor(pathname, langCode = 'ar') {
  const lang = langOf(langCode);
  let clean = String(pathname || '/').slice(0, 300);
  while (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
  if (clean === '') clean = '/';
  const data = await loadCatalog();
  if (STATIC[clean]) {
    const keys = STATIC[clean];
    const title = say(lang, keys.title);
    const h1 = say(lang, keys.h1).split(' | ')[0];
    const description = say(lang, keys.description);
    return { status: 200, page: withSite({ title, description, path: clean, lang, ld: [breadcrumbs([{ name: brandIn(lang), path: '/' }, { name: h1, path: clean }], lang)], body: `<h1>${esc(h1)}</h1><p>${esc(description)}</p>` }, data) };
  }
  const done = page => (page ? { status: 200, page: withSite({ ...page, lang: page.lang || lang }, data) } : { status: 404, page: null });
  if (clean === '/') return done(homePage(data, lang));
  if (clean === '/services') return done(servicesPage(data, lang));
  let match = clean.match(/^\/services\/category\/([A-Za-z0-9_-]{1,100})\/(\d{1,9}(?:-[a-z0-9-]{0,80})?)$/);
  if (match) return done(cityCategoryPage(data, match[1], match[2], lang));
  match = clean.match(/^\/services\/category\/([A-Za-z0-9_-]{1,100})$/);
  if (match) return done(categoryPage(data, match[1], lang));
  match = clean.match(/^\/providers\/(\d{1,9})$/);
  if (match) { const page = await providerPage(match[1]); return page ? { status: 200, page: withSite({ ...page, lang: 'ar', single: true }, data) } : null; }
  match = clean.match(/^\/services\/(\d{1,9})$/);
  if (match) return done(servicePage(data, match[1], lang));
  return null;
}

const TOKEN = /^[A-Za-z0-9_-]{8,120}$/;
function verificationTags(v = {}) {
  return (TOKEN.test(v.google || '') ? `    <meta name="google-site-verification" content="${esc(v.google)}" />\n` : '')
    + (TOKEN.test(v.bing || '') ? `    <meta name="msvalidate.01" content="${esc(v.bing)}" />\n` : '');
}

function render(page) {
  let html = indexHtml();
  if (!html) return null;
  // AYK-532: the domain-ownership token set from the admin panel, in the HTML the crawler receives (it runs no JavaScript).
  html = require('./domainVerification').inject(html);
  if (!page) return html.replace('<head>', '<head>\n    <meta name="robots" content="noindex" />');
  const lang = langOf(page.lang);
  const address = code => `${SITE}${withLang(page.path === '/' ? '/' : page.path, code)}`;
  const url = address(lang);
  // AYK-569: the same page in every language (hreflang), Arabic as the default; not for a page kept out of search.
  const alternates = page.noindex || page.single ? '' : `${LANGS.map(code => `    <link rel="alternate" hreflang="${code}" href="${esc(address(code))}" />`).join('\n')}\n    <link rel="alternate" hreflang="x-default" href="${esc(address('ar'))}" />\n`;
  html = html
    .replace(/<html([^>]*)>/, (whole, attrs) => `<html${attrs.replace(/\s(lang|dir)="[^"]*"/g, '')} lang="${lang}" dir="${RTL.has(lang) ? 'rtl' : 'ltr'}">`)
    .replace(/<meta property="og:locale" content="[^"]*"\s*\/?>/, () => `<meta property="og:locale" content="${LOCALE[lang]}" />`)
    .replace(/<meta property="og:site_name" content="[^"]*"\s*\/?>/, () => `<meta property="og:site_name" content="${esc(brandIn(lang))}" />`)
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(page.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${esc(page.description)}" />`)
    // The page's own search words (AYK-337): the profession as people write it, its services and
    // its city, after the site's name in its usual spellings.
    .replace(/<meta name="keywords" content="[^"]*"\s*\/?>/, found => (page.keywords?.length
      ? `<meta name="keywords" content="${esc([...new Set(['أي خدمة', 'اي خدمة', 'aykdmh', ...page.keywords.map(w => String(w).trim()).filter(Boolean)])].slice(0, 60).join(', '))}" />` : found))
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${esc(page.title)}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${esc(page.description)}" />`)
    .replace('</head>', () => `${page.noindex ? '    <meta name="robots" content="noindex" />\n' : ''}${verificationTags(page.verification)}    <meta name="ayk-seo" content="${lang}" />\n${alternates}    <link rel="canonical" href="${esc(url)}" />\n    <meta property="og:url" content="${esc(url)}" />\n    ${page.ld.map(jsonLd).join('\n    ')}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root"><main class="seo-static" dir="${RTL.has(lang) ? 'rtl' : 'ltr'}" lang="${lang}" style="max-width:56rem;margin:0 auto;padding:1rem;font-family:Cairo,Tahoma,sans-serif;line-height:1.9">${page.body}</main></div>`);
  return html;
}

async function sitemap() {
  const data = await loadCatalog();
  const { categories, services, cities } = data;
  // AYK-569: each page with its copy in every language listed beside it (hreflang). The profession-by-city pages
  // are listed in Arabic only (35 × 114 cities in eleven languages would be tens of thousands of near-identical pages);
  // their other languages are reached from the links of the profession pages. No «lastmod»: a date that is always
  // today tells search engines nothing.
  const translated = [
    ['/', '1.0', 'daily'], ['/services', '0.9', 'weekly'], ['/providers/map', '0.6', 'weekly'], ['/guide', '0.5', 'monthly'],
    ...categories.map(c => [`/services/category/${c.slug}`, '0.8', 'weekly']),
    ...services.map(s => [`/services/${s.id}`, '0.8', 'weekly']),
  ];
  const arabicOnly = [
    ...categories.flatMap(c => coveredCities(data, c).map(city => [`/services/category/${c.slug}/${city.slug}`, '0.7', 'weekly'])),
    ['/privacy', '0.2', 'yearly'], ['/terms', '0.2', 'yearly'],
  ];
  const others = p => `${LANGS.map(code => `<xhtml:link rel="alternate" hreflang="${code}" href="${esc(SITE + withLang(p, code))}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${esc(SITE + p)}"/>`;
  const entries = [
    ...translated.flatMap(([p, priority, freq]) => LANGS.map(code => `  <url><loc>${esc(SITE + withLang(p, code))}</loc>${others(p)}<changefreq>${freq}</changefreq><priority>${code === 'ar' ? priority : (Number(priority) * 0.9).toFixed(1)}</priority></url>`)),
    ...arabicOnly.map(([p, priority, freq]) => `  <url><loc>${esc(SITE + p)}</loc><changefreq>${freq}</changefreq><priority>${priority}</priority></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`;
}

module.exports = { pageFor, render, sitemap, warm, LANGS };
