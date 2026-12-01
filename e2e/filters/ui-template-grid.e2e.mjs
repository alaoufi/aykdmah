// AYK-517: the «grid» template the owner chose (خ1). A visitor picks it in the appearance menu; the providers on the home page become
// tiles (2 columns on a phone, 3 on a tablet, 4 on a computer), nothing overflows the screen, the choice survives a reload, in Arabic
// (right to left) and English (left to right), and the classic look is untouched until it is chosen.
import { fixtures, check, summary, saveReport } from './lib.mjs';
import { wanted, VIEWPORTS, openAs, goto, settle, close } from './lib-ui.mjs';

const tracks = async page => page.evaluate(() => {
  const grid = document.querySelector('.ayk-provider-grid');
  return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
});
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const WANT = { mobile: 2, tablet: 3, desktop: 4 };
const CLASSIC = { mobile: 1, tablet: 2, desktop: 2 };

for (const viewport of wanted) {
  for (const lang of ['ar', 'en']) {
    const page = await openAs({ viewport });
    await page.addInitScript(l => { try { localStorage.setItem('lsm_lang', l); } catch (_) { /* private mode */ } }, lang);
    await goto(page, '/');
    await page.getByTestId('guest-home').waitFor({ timeout: 30000 });
    await page.getByTestId('guest-tab-providers').click(); await settle(page);
    const label = `UI template ${viewport} ${lang}`;
    check(`${label}: classic is the default look`, (await page.evaluate(() => document.documentElement.getAttribute('data-template'))) === 'classic', '');
    const before = await tracks(page);
    check(`${label}: classic keeps ${CLASSIC[viewport]} column(s) of providers`, before === CLASSIC[viewport], `got ${before}`);

    // choose the template in the appearance menu, as a visitor would
    await page.getByRole('button', { name: lang === 'ar' ? 'المظهر' : 'Appearance' }).first().click();
    await page.getByTestId('template-grid').click(); await settle(page);
    await page.waitForFunction(() => document.documentElement.getAttribute('data-template') === 'grid');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const after = await tracks(page);
    check(`${label}: the grid template shows ${WANT[viewport]} columns`, after === WANT[viewport], `got ${after}`);
    const tiles = await page.locator('.ayk-provider-tile').count();
    check(`${label}: the providers are shown as tiles`, tiles > 0, `tiles ${tiles}`);
    const columnFlow = await page.evaluate(() => { const t = document.querySelector('.ayk-provider-tile'); return t ? getComputedStyle(t).flexDirection : ''; });
    check(`${label}: a tile stacks its picture, name and buttons`, columnFlow === 'column', columnFlow);
    check(`${label}: nothing runs past the screen's edge`, (await overflow(page)) <= 0, `overflow ${await overflow(page)}`);

    // it is kept, and the classic look comes back by choosing it
    await page.reload(); await page.getByTestId('guest-home').waitFor({ timeout: 30000 });
    await page.getByTestId('guest-tab-providers').click(); await settle(page);
    check(`${label}: the choice survives a reload`, (await page.evaluate(() => document.documentElement.getAttribute('data-template'))) === 'grid' && (await tracks(page)) === WANT[viewport], '');
    await page.getByRole('button', { name: lang === 'ar' ? 'المظهر' : 'Appearance' }).first().click();
    await page.getByTestId('template-classic').click(); await settle(page);
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    check(`${label}: choosing classic brings the old look back`, (await tracks(page)) === CLASSIC[viewport], `got ${await tracks(page)}`);
    check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.context().close();
  }
}

// A signed-in member's home lists providers too (MatchingProviders): the grid applies there as well.
for (const viewport of wanted) {
  const client = fixtures.clients[2];
  const page = await openAs({ token: client.token, viewport });
  await page.addInitScript(() => { try { localStorage.setItem('ayk_theme_prefs', JSON.stringify({ template: 'grid' })); } catch (_) { /* private mode */ } });
  await goto(page, '/'); await settle(page, 1500);
  await page.waitForFunction(() => document.documentElement.getAttribute('data-template') === 'grid', null, { timeout: 15000 }).catch(() => {});
  const cols = await page.evaluate(() => { const g = document.querySelector('.ayk-match-grid'); return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : -1; });
  check(`UI template member ${viewport}: providers list has ${WANT[viewport]} columns`, cols === WANT[viewport], `got ${cols}`);
  check(`UI template member ${viewport}: nothing runs past the edge`, (await overflow(page)) <= 0, `overflow ${await overflow(page)}`);
  await page.context().close();
}
await close();
saveReport('ui-template-grid');
process.exit(summary('UI template grid').length ? 1 : 0);
