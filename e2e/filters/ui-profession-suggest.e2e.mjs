// AYK-547: «لم أجد المهنة المناسبة لي»: the last choice of the profession lists (requester's select, provider's chips) opens a field;
// the profession waits for the administration, which sees it in the notification inbox, approves it, and the person is told.
import { fixtures, connect, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
let n = 50;
for (const viewport of wanted) {
  n += 1;
  const label = `UI profession suggest ${viewport}`;
  const client = fixtures.clients[n]; const provider = fixtures.providers[n];
  const nameA = `مهنة طالب ${viewport} ${Date.now() % 100000}`;
  const nameB = `مهنة مقدم ${viewport} ${Date.now() % 100000}`;

  // requester: the last choice of the select
  const page = await openAs({ token: client.token, viewport });
  await goto(page, '/requests/new'); await settle(page, 1500);
  const select = page.getByTestId('request-category');
  await select.waitFor({ timeout: 30000 });
  const options = await select.locator('option').allInnerTexts();
  check(`${label}: the last choice of the list is «إضافة مهنة غير مدرجة»`, options[options.length - 1].includes('إضافة مهنة غير مدرجة'), options.slice(-2).join(' | '));
  check(`${label}: the field is closed at first`, (await page.getByTestId('profession-suggest').count()) === 0, '');
  await select.selectOption({ value: '__other__' }); await settle(page, 300);
  check(`${label}: choosing it opens the field`, await page.getByTestId('profession-suggest').isVisible(), '');
  check(`${label}: send waits for a name`, await page.getByTestId('profession-suggest-send').isDisabled(), '');
  await page.getByTestId('profession-suggest-name').fill(nameA);
  await page.getByTestId('profession-suggest-send').click(); await settle(page, 1200);
  const thanks = await page.getByTestId('profession-suggest-message').innerText({ timeout: 8000 }).catch(async () => `NO MESSAGE; box: ${(await page.getByTestId('profession-suggest').innerText().catch(() => 'no box')).slice(0, 200)}`);
  check(`${label}: the member is thanked`, thanks.includes('وصل اقتراحك'), thanks);
  const rowA = (await sql(`SELECT id, status FROM profession_suggestions WHERE name = $1`, [nameA]))[0];
  check(`${label}: it waits for the administration`, rowA?.status === 'pending', JSON.stringify(rowA));
  await page.screenshot({ path: `docs/profession-suggest/${viewport}-requester.png` });
  check(`${label}: no page errors (requester)`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();

  // provider: the last chip of the professions
  const prov = await openAs({ token: provider.token, viewport });
  await goto(prov, '/profile'); await settle(prov, 1500);
  const open = prov.getByTestId('profession-suggest-open');
  await open.first().waitFor({ timeout: 30000 }).catch(() => {});
  check(`${label}: the provider's list ends with the same choice`, (await open.count()) >= 1, '');
  if (await open.count()) {
    // AYK-556: under the list, one full-width choice (not a chip inside it)
    const geometry = await prov.evaluate(() => {
      const block = document.querySelector('[data-testid="profession-suggest-block"]');
      const picker = block?.closest('[data-professions-picker]');
      const buttons = picker ? [...picker.querySelectorAll('button[aria-pressed]')] : [];
      const last = buttons.at(-1)?.getBoundingClientRect(); const box = block?.getBoundingClientRect(); const wide = picker?.getBoundingClientRect();
      return { below: Boolean(last && box && box.top >= last.bottom - 1), full: Boolean(box && wide && box.width >= wide.width * 0.95) };
    });
    check(`${label}: «إضافة مهنة غير مدرجة» sits under the professions list`, geometry.below, JSON.stringify(geometry));
    check(`${label}: it takes the full width`, geometry.full, JSON.stringify(geometry));
    check(`${label}: its words are «إضافة مهنة غير مدرجة»`, (await open.first().innerText()).includes('إضافة مهنة غير مدرجة'), '');
    await open.first().scrollIntoViewIfNeeded(); await open.first().click(); await settle(prov, 300);
    await prov.getByTestId('profession-suggest-name').fill(nameB);
    await prov.getByTestId('profession-suggest-send').click(); await settle(prov, 1200);
    check(`${label}: the provider's suggestion is kept`, (await sql(`SELECT 1 FROM profession_suggestions WHERE name = $1 AND status = 'pending'`, [nameB])).length === 1, '');
    await prov.screenshot({ path: `docs/profession-suggest/${viewport}-provider.png` });
  }
  await prov.context().close();

  // the administration: the notice, the review, the approval
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/notifications'); await settle(admin, 1500);
  const notice = admin.getByTestId('admin-notification').filter({ hasText: nameA });
  check(`${label}: «إضافة مهنة تنتظر الموافقة» is in the inbox with its source`, (await notice.count()) === 1 && (await notice.first().innerText()).includes('إضافة مهنة تنتظر الموافقة') && (await notice.first().getByTestId('admin-notification-source').innerText()).includes('المهن المقترحة'), '');
  await goto(admin, '/admin/categories?suggestions=1'); await settle(admin, 1500);
  const card = admin.getByTestId('profession-suggestion').filter({ hasText: nameA });
  check(`${label}: the review list shows it`, (await card.count()) === 1, '');
  await admin.screenshot({ path: `docs/profession-suggest/${viewport}-admin.png` });
  const arabic = `مهنة معتمدة ${viewport} ${Date.now() % 100000}`;
  await card.first().getByTestId('profession-suggestion-name').fill(arabic);
  await card.first().getByTestId('profession-suggestion-approve').click(); await settle(admin, 2500);
  const made = (await sql(`SELECT id, name_ar FROM categories WHERE name_ar = $1`, [arabic]))[0];
  check(`${label}: approving creates the profession`, !!made, '');
  const told = await api('/notifications', { token: client.token });
  check(`${label}: the member is told`, (told.data || []).some(x => x.type === 'profession_approved'), '');
  check(`${label}: the profession shows in the public list`, ((await api('/categories')).data || []).some(c => c.name_ar === arabic), '');
  await goto(admin, '/admin/categories?suggestions=1'); await settle(admin, 1200);
  check(`${label}: it left the waiting list`, (await admin.getByTestId('profession-suggestion').filter({ hasText: nameA }).count()) === 0, '');
  check(`${label}: no page errors (admin)`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}
await close();
saveReport('ui-profession-suggest');
process.exit(summary('UI profession suggest').length ? 1 : 0);
