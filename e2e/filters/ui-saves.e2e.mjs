// AYK-573 (the owner: «تأكد من حفظ الموقع … ويعطي رسالة تأكيدية بحفظ الموقع بنجاح؛ اخشى انه يعطي رسالة حفظ واذا خرجت ثم
// رجعت تجده لم يحفظ»): a save says «تم حفظ … بنجاح» only when the server kept it, says so when it did not, says
// «no changes» when nothing changed, and leaving with an unsaved change asks first. Three screen sizes, test database.
import { readFileSync } from 'node:fs';
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const AR = JSON.parse(readFileSync(new URL('../../client/src/i18n/locales/ar.json', import.meta.url), 'utf8'));
const member = fixtures.clients[3];
const sql = await connect();
const flashText = async page => (await page.getByTestId('flash').first().innerText({ timeout: 8000 }).catch(() => '')).trim();

for (const viewport of wanted) {
  const label = `UI saves ${viewport}`;
  const page = await openAs({ token: member.token, viewport });
  const puts = [];
  page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/users/me')) puts.push(r.url()); });
  await goto(page, '/profile');
  await page.getByTestId('profile-submit').waitFor({ timeout: 30000 });
  await settle(page, 800);

  // nothing changed: nothing is sent, and it says the details are as saved
  await page.getByTestId('profile-submit').click();
  const none = await flashText(page);
  check(`${label}: save with no change says «${AR.profile.nothing_to_save}»`, none.includes(AR.profile.nothing_to_save), `«${none}»`);
  check(`${label}: save with no change sends nothing`, puts.length === 0, puts.join(' '));
  await page.getByTestId('flash-ok').click().catch(() => {});

  // a real change: «تم حفظ بيانات حسابك بنجاح», kept in the database, and shown again after leaving and coming back
  const name = `عضو تجربة ${viewport} ${Date.now() % 100000}`;
  await page.locator('#profile-full_name').fill(name);
  await page.getByTestId('profile-submit').click();
  const saved = await flashText(page);
  const want = AR.profile.saved_what.replace('{{what}}', AR.saved_what.account);
  check(`${label}: the message names what was saved («${want}»)`, saved.includes(want), `«${saved}»`);
  const row = (await sql('SELECT full_name FROM users WHERE id = $1', [member.id]))[0];
  check(`${label}: the name is in the database`, row?.full_name === name, row?.full_name);
  await page.getByTestId('flash-ok').click().catch(() => {});
  await goto(page, '/'); await settle(page, 600);
  await goto(page, '/profile'); await page.locator('#profile-full_name').waitFor({ timeout: 30000 }); await settle(page, 800);
  check(`${label}: back on the page, the saved name is there`, (await page.locator('#profile-full_name').inputValue()) === name);

  // the server answers but did not keep the change: «لم يُحفظ», never «تم»
  await page.route('**/api/users/me', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body?.data) body.data.full_name = 'اسم آخر لم يُرسل';
    return route.fulfill({ response, json: body });
  });
  await page.locator('#profile-full_name').fill(`${name} ٢`);
  await page.getByTestId('profile-submit').click();
  await page.getByTestId('app-dialog').waitFor({ timeout: 8000 }).catch(() => {});
  const dialog = (await page.getByTestId('app-dialog').innerText().catch(() => '')).trim();
  check(`${label}: an answer that does not hold the change shows «${AR.profile.not_saved}»`, dialog.includes(AR.profile.not_saved), `«${dialog.slice(0, 80)}»`);
  check(`${label}: and no «saved» message`, !(await page.getByTestId('flash').count()));
  await page.getByTestId('app-dialog').getByRole('button').first().click().catch(() => {});
  await page.unroute('**/api/users/me');

  // leaving with that change not saved asks first
  await page.locator('footer a[href="/guide"]').first().click();
  await page.getByTestId('app-dialog').waitFor({ timeout: 8000 }).catch(() => {});
  const ask = (await page.getByTestId('app-dialog').innerText().catch(() => '')).trim();
  check(`${label}: leaving with an unsaved change asks «${AR.profile.unsaved_title}»`, ask.includes(AR.profile.unsaved_title), `«${ask.slice(0, 80)}»`);
  check(`${label}: and stays on the page until answered`, new URL(page.url()).pathname === '/profile', page.url());
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}

await close();
saveReport('ui-saves');
process.exit(summary('UI saves').length ? 1 : 0);
