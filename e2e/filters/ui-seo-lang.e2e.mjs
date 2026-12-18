// AYK-569 (the owner: «الاهتمام بالنشر على المتصفحات وباللغات المدرجة»): what a search engine reads after running the site.
// The page is served as the web server serves it to visitors (the search-engine copy from /api/seo/page), then the app runs,
// as Google's renderer does. The page keeps its own title and language, and opens in the language of its link.
import { fixtures, check, summary, saveReport, BASE } from './lib.mjs';
import { wanted, launch, settle, close } from './lib-ui.mjs';

const BOT = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const service = Number(fixtures.servicesOf ? Object.values(fixtures.servicesOf).flat()[0] : 1) || 1;

async function open({ viewport, route, userAgent, locale = 'en-US' }) {
  const browser = await launch();
  const sizes = { mobile: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1366, height: 768 } };
  const context = await browser.newContext({ viewport: sizes[viewport], locale, ...(userAgent ? { userAgent } : {}) });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  // the web server's rule: a public page is the search-engine copy of that page
  await page.route(url => url.origin === new URL(BASE).origin && !url.pathname.startsWith('/api') && !/\.[a-z0-9]+$/i.test(url.pathname), async (r) => {
    if (r.request().resourceType() !== 'document') return r.continue();
    const url = new URL(r.request().url());
    const answer = await fetch(`${BASE}/api/seo/page${url.pathname === '/' ? '/' : url.pathname}${url.search}`);
    await r.fulfill({ status: answer.status, headers: { 'content-type': 'text/html; charset=utf-8' }, body: await answer.text() });
  });
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.querySelector('main.seo-static') || document.querySelector('#root > :not(main.seo-static)'), null, { timeout: 30000 }).catch(() => {});
  await settle(page, 2500);
  return page;
}

for (const viewport of wanted) {
  const label = `UI seo ${viewport}`;
  for (const [route, lang, words] of [
    ['/', 'ar', 'صيانة منزلية'],
    ['/?lang=ur', 'ur', 'گھر کی مرمت'],
    ['/?lang=en', 'en', 'Home maintenance'],
    [`/services/${service}?lang=am`, 'am', 'ባለሙያዎች'],
    ['/services?lang=tr', 'tr', 'Tüm ev ve bakım hizmetleri'],
  ]) {
    const page = await open({ viewport, route, userAgent: BOT });
    const seen = await page.evaluate(() => ({ title: document.title, lang: document.documentElement.lang, dir: document.documentElement.dir, desc: document.querySelector('meta[name="description"]')?.content || '', canonical: document.querySelector('link[rel="canonical"]')?.href || '', alternates: document.querySelectorAll('link[rel="alternate"][hreflang]').length }));
    check(`${label} ${route}: after the app runs, the page is in its language (${seen.lang})`, seen.lang === lang && seen.dir === (['ar', 'ur'].includes(lang) ? 'rtl' : 'ltr'), JSON.stringify(seen));
    check(`${label} ${route}: the server's own title is kept («${seen.title.slice(0, 60)}»)`, seen.title.includes(words), JSON.stringify(seen));
    check(`${label} ${route}: the description is the page's, not the general one`, seen.desc.length > 40 && !/Faster service, easier life|خدمة أسرع، حياة أسهل/.test(seen.desc), seen.desc.slice(0, 120));
    check(`${label} ${route}: it lists its copies in the eleven languages`, seen.alternates === 12, String(seen.alternates));
    check(`${label} ${route}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.context().close();
  }
  // a person (not a robot) arriving from an Urdu search result: the site opens in Urdu
  const person = await open({ viewport, route: '/?lang=ur', locale: 'ar-SA' });
  check(`${label}: a first visit from an Urdu link opens in Urdu`, await person.evaluate(() => document.documentElement.lang) === 'ur', await person.evaluate(() => document.documentElement.lang));
  await person.context().close();
  // a visitor who already chose Arabic on this device keeps Arabic
  const returning = await (await launch()).newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
  await returning.addInitScript(() => { try { localStorage.setItem('lsm_lang', 'ar'); } catch (_) { /* storage */ } });
  const back = await returning.newPage();
  await back.goto(`${BASE}/?lang=en`, { waitUntil: 'domcontentloaded' }); await settle(back, 2500);
  check(`${label}: a language already chosen on the device is kept`, await back.evaluate(() => document.documentElement.lang) === 'ar', await back.evaluate(() => document.documentElement.lang));
  await returning.close();
}
await close();
saveReport('ui-seo-lang');
process.exit(summary('UI seo').length ? 1 : 0);
