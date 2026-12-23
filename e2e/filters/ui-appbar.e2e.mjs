// AYK-578 (the owner: «عدد التنزيلات في قوقل بلاي ضعيف جدا … اجعله يحسب التنزيلات»): an Android phone in the browser is
// offered the Google Play app (the Play Store app opens), the site's manifest prefers the Play app to installing the site,
// a computer and the app itself do not see the bar, and «لاحقًا» hides it. Test database.
import { readFileSync } from 'node:fs';
import { check, summary, saveReport, BASE } from './lib.mjs';
import { launch, close, settle } from './lib-ui.mjs';

const AR = JSON.parse(readFileSync(new URL('../../client/src/i18n/locales/ar.json', import.meta.url), 'utf8'));
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const browser = await launch();
const open = async (userAgent, viewport = { width: 390, height: 844 }) => {
  const context = await browser.newContext({ locale: 'ar-SA', userAgent, viewport, bypassCSP: true });
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' }); await settle(page, 1500);
  return page;
};

// the manifest
const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json().catch(() => null);
check('AppBar: the manifest prefers the Google Play app', manifest?.prefer_related_applications === true
  && manifest?.related_applications?.some(a => a.platform === 'play' && a.id === 'sa.aykdmh.app'), JSON.stringify(manifest?.related_applications));

// Android in the browser
const phone = await open(ANDROID);
const bar = phone.getByTestId('app-download-bar');
check('AppBar: an Android phone in the browser sees the bar', await bar.count() === 1);
check(`AppBar: it says «${AR.app_bar.text}»`, (await bar.innerText().catch(() => '')).includes(AR.app_bar.text));
const href = await phone.getByTestId('app-download-go').getAttribute('href').catch(() => '');
check('AppBar: «تحميل» opens the Play Store app on this app', /^intent:\/\/details\?id=sa\.aykdmh\.app#Intent;scheme=market;package=com\.android\.vending;/.test(href || ''), href);
await phone.getByTestId('app-download-later').click(); await settle(phone, 300);
check('AppBar: «لاحقًا» hides it', await phone.getByTestId('app-download-bar').count() === 0);
await phone.reload({ waitUntil: 'domcontentloaded' }); await settle(phone, 1500);
check('AppBar: and it stays hidden after reopening', await phone.getByTestId('app-download-bar').count() === 0);
check('AppBar: no page errors (phone)', phone.errors.length === 0, phone.errors.slice(0, 2).join(' | '));
await phone.context().close();

// a computer
const desk = await open('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', { width: 1280, height: 800 });
check('AppBar: a computer does not see it', await desk.getByTestId('app-download-bar').count() === 0);
await desk.context().close();

// inside the Android app (it names its version when it opens the site)
const appContext = await browser.newContext({ locale: 'ar-SA', userAgent: ANDROID, viewport: { width: 390, height: 844 } });
const app = await appContext.newPage();
await app.goto(`${BASE}/?app=9.9.9&src=play`, { waitUntil: 'domcontentloaded' }); await settle(app, 1500);
check('AppBar: inside the app it is not shown', await app.getByTestId('app-download-bar').count() === 0);
await appContext.close();

await close();
saveReport('ui-appbar');
process.exit(summary('UI app bar').length ? 1 : 0);
