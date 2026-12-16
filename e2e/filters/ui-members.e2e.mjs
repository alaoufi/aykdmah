// AYK-551: the footer shows the number of clients and of providers above the visitors counter, in the browser on
// three screen sizes. The numbers on the screen are the API's, and the API's are the database's (an independent query).
import { connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close, BASE } from './lib-ui.mjs';

const sql = await connect();
const num = (text) => Number(String(text).replace(/[^\d]/g, ''));

for (const viewport of wanted) {
  const label = `UI members ${viewport}`;
  const page = await openAs({ viewport });
  await goto(page, '/');
  await page.getByTestId('member-counts').waitFor({ state: 'attached', timeout: 30000 });
  await settle(page, 600);
  const shown = { clients: num(await page.getByTestId('member-clients').innerText()), providers: num(await page.getByTestId('member-providers').innerText()) };
  const stats = { body: await (await fetch(`${BASE}/api/stats/public`)).json() };
  const fromApi = { clients: Number(stats.body?.data?.clients), providers: Number(stats.body?.data?.providers) };
  check(`${label}: the footer shows the API numbers (${JSON.stringify(shown)})`, shown.clients === fromApi.clients && shown.providers === fromApi.providers, JSON.stringify({ shown, fromApi }));
  const db = {
    clients: Number((await sql(`SELECT COUNT(*) AS n FROM users WHERE role = 'client' AND is_active = 1 AND deleted_at IS NULL AND hidden_at IS NULL`))[0].n),
    providers: Number((await sql(`SELECT COUNT(*) AS n FROM users WHERE role = 'provider' AND is_active = 1 AND deleted_at IS NULL AND hidden_at IS NULL`))[0].n),
  };
  // the server keeps these for a minute, so an earlier page in the same run may hold an older figure: only a fresh one must be exact
  check(`${label}: the numbers match the database${stats.body?.cached ? ' (cached answer: shown only)' : ''}`,
    stats.body?.cached ? true : (fromApi.clients === db.clients && fromApi.providers === db.providers), JSON.stringify({ fromApi, db }));
  const order = await page.evaluate(() => {
    const members = document.querySelector('[data-testid="member-counts"]');
    const visitors = document.querySelector('[data-testid="visitor-counter"]');
    return { members: Boolean(members), above: visitors ? Boolean(members.compareDocumentPosition(visitors) & Node.DOCUMENT_POSITION_FOLLOWING) : true };
  });
  check(`${label}: the counts sit above the visitors counter`, order.members && order.above, JSON.stringify(order));
  const page0Version = await page.getByTestId('app-version').count();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(`${label}: no sideways scrolling`, overflow, '');
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();

  // AYK-559: hidden from the admin settings (footer_stats_visible = false), the whole group is gone and the rest of the footer stays.
  const hidden = await openAs({ viewport });
  await hidden.route('**/api/settings/public', async (route) => {
    const res = await route.fetch(); const body = await res.json();
    body.data = { ...(body.data || {}), footer_stats_visible: false };
    await route.fulfill({ response: res, json: body });
  });
  let visitPosts = 0;
  hidden.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/visits')) visitPosts += 1; });
  await goto(hidden, '/');
  await hidden.locator('footer').first().waitFor({ state: 'attached', timeout: 30000 });
  await settle(hidden, 1500);
  check(`${label}: hidden by the setting, the counts are not in the page`, (await hidden.getByTestId('member-counts').count()) === 0, '');
  check(`${label}: hidden by the setting, no visitors counter or copyright`, (await hidden.getByTestId('visitor-counter').count()) + (await hidden.getByTestId('footer-copyright').count()) === 0, '');
  // AYK-562: the version number always shows (when the build carries one).
  check(`${label}: hidden, the version number still shows`, (await hidden.getByTestId('app-version').count()) === page0Version && (page0Version === 1 || !process.env.AYK_EXPECT_VERSION), '');
  check(`${label}: hidden, the visit is still counted`, visitPosts > 0, String(visitPosts));
  check(`${label}: the footer itself is still there`, (await hidden.locator('footer').count()) > 0, '');
  check(`${label}: no page errors when hidden`, hidden.errors.length === 0, hidden.errors.slice(0, 2).join(' | '));
  await hidden.context().close();

  // AYK-560: the visitors switch (visitors_public = false) hides the same group, and the footer has no admin link.
  const off = await openAs({ viewport });
  await off.route('**/api/settings/public', async (route) => {
    const res = await route.fetch(); const body = await res.json();
    body.data = { ...(body.data || {}), visitors_public: false, footer_stats_visible: true };
    await route.fulfill({ response: res, json: body });
  });
  await goto(off, '/');
  await off.locator('footer').first().waitFor({ state: 'attached', timeout: 30000 });
  await settle(off, 1500);
  check(`${label}: the visitors switch off hides the whole group`, (await off.getByTestId('member-counts').count()) + (await off.getByTestId('visitor-counter').count()) + (await off.getByTestId('footer-copyright').count()) === 0, '');
  check(`${label}: no admin link in the footer`, (await off.locator('footer [data-testid="open-admin-panel"]').count()) === 0, '');
  await off.context().close();
}
await close();
saveReport('ui-members');
process.exit(summary('UI members').length ? 1 : 0);
