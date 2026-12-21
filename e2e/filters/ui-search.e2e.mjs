// AYK-576 (the owner: «ابي بحث بالرئيسية بالمهن و الكتابة»): the home search box. Typing a profession however it is written
// (ة/ه، أ/ا، ي/ى) shows it to pick; the results are that profession's providers and open requests, the same the server
// lists; words that match nothing say so. For a visitor, a requester and a provider, on three screen sizes, test database.
import { readFileSync } from 'node:fs';
import { fixtures, connect, check, summary, saveReport, api, qs } from './lib.mjs';
import { wanted, openAs, goto, settle, close, requestIdsIn } from './lib-ui.mjs';

const AR = JSON.parse(readFileSync(new URL('../../client/src/i18n/locales/ar.json', import.meta.url), 'utf8'));
const sql = await connect();
// a profession with providers, written the other way (ة→ه، أ/إ/آ→ا، ى→ي)
const row = (await sql(`SELECT c.id, c.name_ar FROM categories c WHERE c.is_active = 1 AND EXISTS (SELECT 1 FROM provider_profiles pp WHERE pp.category_id = c.id) ORDER BY c.id LIMIT 1`))[0];
const typed = String(row.name_ar).replace(/ة/g, 'ه').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
const who = [['visitor', null, '/'], ['requester', fixtures.clients[1].token, '/'], ['provider', fixtures.providers[1].token, '/provider']];

for (const viewport of wanted) {
  for (const [role, token, home] of who) {
    const label = `UI search ${role} ${viewport}`;
    const page = await openAs({ token, viewport });
    await goto(page, home);
    await page.getByTestId('home-search-input').waitFor({ timeout: 30000 });
    check(`${label}: the search box is on the home`, await page.getByTestId('home-search-input').isVisible());
    await page.getByTestId('home-search-input').fill(typed); await settle(page, 1200);
    const options = (await page.getByTestId('home-search-option').allInnerTexts()).map(s => s.trim());
    check(`${label}: «${typed}» offers «${row.name_ar}»`, options.some(s => s.endsWith(row.name_ar)), JSON.stringify(options));
    await page.getByTestId('home-search-option').filter({ hasText: row.name_ar }).first().click();
    await page.getByTestId('search-title').waitFor({ timeout: 30000 }); await settle(page, 1500);
    const title = (await page.getByTestId('search-title').innerText()).trim();
    check(`${label}: the results are titled «${AR.search.results_for.replace('{{name}}', row.name_ar)}»`, title.endsWith(AR.search.results_for.replace('{{name}}', row.name_ar)), `«${title}»`);
    const wantProviders = ((await api(`/providers/matching?${qs({ scope: 'all', category_ids: row.id })}`, { token })).data?.providers || []).map(p => Number(p.id)).slice(0, 10);
    const shownProviders = await page.$$eval('[data-testid="search-provider"] a[href^="/providers/"]', as => as.map(a => Number(a.getAttribute('href').split('/').pop())));
    check(`${label}: the providers are the server's for that profession`, JSON.stringify(shownProviders) === JSON.stringify(wantProviders), `shown ${shownProviders.length} want ${wantProviders.length}`);
    const wantRequests = ((await api(`/requests/nearby?${qs({ limit: 20, status: 'open', category_ids: row.id })}`, { token })).data || []).map(r => Number(r.id));
    const shownRequests = await requestIdsIn(page, '[data-testid="search-requests"]');
    check(`${label}: the open requests are the server's for that profession (${wantRequests.length})`, wantRequests.length === 0 ? (await page.getByTestId('search-no-requests').count()) === 1 : JSON.stringify(shownRequests) === JSON.stringify(wantRequests), `shown ${shownRequests.length} want ${wantRequests.length}`);
    // words that match nothing
    await page.getByTestId('home-search-input').fill('زززقققغغغ'); await settle(page, 600);
    check(`${label}: nothing found says «${AR.search.no_profession}»`, (await page.getByTestId('home-search-none').innerText().catch(() => '')).includes(AR.search.no_profession));
    await page.getByTestId('home-search-go').click(); await settle(page, 1000);
    check(`${label}: and «ابحث» then says so on the results page`, (await page.getByTestId('search-nothing').count()) === 1, page.url());
    check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.context().close();
  }
}
await close();
saveReport('ui-search');
process.exit(summary('UI search').length ? 1 : 0);
