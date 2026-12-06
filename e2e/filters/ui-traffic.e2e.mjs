// AYK-548: the visitor sources: a visit opened from a TikTok campaign link is recorded (source, campaign, device, behaviour, sign-up step),
// an administrator is not, and the administration's page ranks the sources and places. Mobile, tablet and desktop.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, launch, VIEWPORTS, openAs, goto, settle, close, BASE } from './lib-ui.mjs';

const sql = await connect();
const UA = {
  mobile: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 musical_ly_2023 BytedanceWebview/d8a',
  tablet: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
};
const WANT = { mobile: 'mobile', tablet: 'tablet', desktop: 'desktop' };
// before any visit: the page says so, and what to do (the administration's own visits are not counted)
{
  await sql('DELETE FROM visit_sessions'); // the earlier test files visited the site too: this one starts with none (the disposable test database)
  const first = wanted[0]; const lonely = await openAs({ adminToken: fixtures.adminToken, viewport: first });
  await goto(lonely, '/admin/traffic'); await settle(lonely, 2000);
  check(`UI traffic ${first}: with no visits yet the page explains it`, await lonely.getByTestId('traffic-empty').isVisible().catch(() => false), '');
  await lonely.screenshot({ path: `docs/traffic/${first}-empty.png` });
  await lonely.context().close();
}
for (const viewport of wanted) {
  const label = `UI traffic ${viewport}`;
  const campaign = `e2e_${viewport}_${Date.now() % 100000}`;
  const browser = await launch();
  const context = await browser.newContext({ locale: 'ar-SA', viewport: VIEWPORTS[viewport], userAgent: UA[viewport], bypassCSP: true });
  // an automated browser says so (navigator.webdriver): a visit like that is called suspicious, so the real-person check hides it
  await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); });
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(`${BASE}/?utm_source=tiktok&utm_medium=cpc&utm_campaign=${campaign}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await settle(page, 2500);
  await page.mouse.click(40, 300); await page.mouse.wheel(0, 400); await settle(page, 1200);
  // a visit that goes away reports at once (the page is hidden)
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await settle(page, 1500);
  let row = (await sql(`SELECT * FROM visit_sessions WHERE campaign = $1`, [campaign]))[0];
  check(`${label}: the visit is recorded with its campaign`, !!row, campaign);
  if (row) {
    check(`${label}: source TikTok and paid`, row.source === 'tiktok' && Number(row.is_paid) === 1, JSON.stringify([row.source, row.is_paid]));
    check(`${label}: the device is told apart`, row.device === WANT[viewport], row.device);
    check(`${label}: touches were counted, so it is real`, Number(row.taps) > 0 && row.quality === 'real', JSON.stringify([row.taps, row.quality]));
    check(`${label}: nothing about the person or the address is kept`, !JSON.stringify(row).match(/127\.0\.0\.1|::1/), '');
  }
  // the sign-up journey: opening the form is a step
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
  await page.goto(`${BASE}/register`, { waitUntil: 'domcontentloaded' }); await settle(page, 2500);
  row = (await sql(`SELECT signup_stage FROM visit_sessions WHERE campaign = $1`, [campaign]))[0];
  check(`${label}: opening the sign-up form is a step of the journey`, Number(row?.signup_stage) >= 1, JSON.stringify(row));
  check(`${label}: no page errors (visitor)`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await context.close();

  // the administration: the page, its ranking, and that its own visit is not counted
  const before = Number((await sql('SELECT COUNT(*) AS n FROM visit_sessions'))[0].n);
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/traffic'); await settle(admin, 2000);
  await admin.getByTestId('admin-traffic').waitFor({ timeout: 30000 });
  check(`${label}: the totals show`, (await admin.getByTestId('traffic-totals').innerText()).includes('الزيارات'), '');
  check(`${label}: the source ranking shows TikTok`, (await admin.getByTestId('traffic-source-filter').locator('option').allInnerTexts()).some(t => t.includes('تيك توك')) && (await admin.getByTestId('traffic-source').innerText()).includes('تيك توك'), '');
  check(`${label}: the funnel and the notes show`, await admin.getByTestId('traffic-funnel').isVisible() && await admin.getByTestId('traffic-notes').isVisible(), '');
  for (const section of ['source', 'region', 'city', 'country', 'campaign', 'in_app', 'device', 'network', 'timeline', 'hours', 'recent']) {
    if (!(await admin.getByTestId(`traffic-${section}`).count())) check(`${label}: the ${section} section exists`, false, '');
  }
  // the time and the date: a column for each day of the period (a week at first) and for each hour of the day
  check(`${label}: a column for each of the 7 days`, (await admin.getByTestId('traffic-days-chart-col').count()) === 7, String(await admin.getByTestId('traffic-days-chart-col').count()));
  check(`${label}: a column for each of the 24 hours`, (await admin.getByTestId('traffic-hours-chart-col').count()) === 24, '');
  check(`${label}: no empty-state note once there are visits`, (await admin.getByTestId('traffic-empty').count()) === 0, '');
  check(`${label}: nothing failed while recording`, (await admin.getByTestId('traffic-problems').count()) === 0, '');
  const todayTitle = await admin.getByTestId('traffic-days-chart-col').last().getAttribute('title');
  check(`${label}: today's column counts this visit`, /[1-9]\d* زيارة/.test(todayTitle || ''), todayTitle);
  const recent = admin.getByTestId('traffic-recent-row').filter({ hasText: 'تيك توك' });
  check(`${label}: the latest visits list shows the visit with its date and source`, (await recent.count()) >= 1 && /\d/.test(await recent.first().innerText()), '');
  const order = await admin.locator('[data-testid^="traffic-"]').evaluateAll(list => list.map(el => el.getAttribute('data-testid')));
  check(`${label}: the date comes first, then the source, then the regions`, order.indexOf('traffic-timeline') < order.indexOf('traffic-source') && order.indexOf('traffic-source') < order.indexOf('traffic-region'), '');
  await admin.getByTestId('traffic-days-30').click(); await settle(admin, 1000);
  check(`${label}: 30 days gives 30 columns`, (await admin.getByTestId('traffic-days-chart-col').count()) === 30, '');
  check(`${label}: the period can change`, (await admin.getByTestId('traffic-days-30').getAttribute('aria-pressed')) === 'true', '');
  const box = await admin.getByTestId('traffic-totals').boundingBox();
  check(`${label}: nothing runs outside the screen`, !!box && box.x >= 0 && box.x + box.width <= admin.viewportSize().width + 1, JSON.stringify(box));
  await admin.screenshot({ path: `docs/traffic/${viewport}.png`, fullPage: false });
  await goto(admin, '/admin'); await settle(admin, 2500);
  check(`${label}: the administrator's own visit is not counted`, Number((await sql('SELECT COUNT(*) AS n FROM visit_sessions'))[0].n) === before, '');
  check(`${label}: no page errors (administration)`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}
await close();
saveReport('ui-traffic');
process.exit(summary('UI traffic').length ? 1 : 0);
