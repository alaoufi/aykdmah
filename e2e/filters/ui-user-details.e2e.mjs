// AYK-549: the administration sees the profession of each provider in the users list, a provider with none shows what they wrote, the ⋮ menu has
// «تفاصيل» with the account in full, and the edit window shows the professions. Mobile, tablet and desktop.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
let n = 60;
for (const viewport of wanted) {
  n += 1;
  const withJob = fixtures.providers[n]; const without = fixtures.providers[n + 5];
  const label = `UI user details ${viewport}`;
  const wrote = `مهنة كتبها ${viewport} ${Date.now() % 100000}`;
  await sql(`UPDATE provider_profiles SET category_id = NULL, service_ids = '[]' WHERE user_id = $1`, [without.id]);
  await sql(`INSERT INTO profession_suggestions (user_id, name, name_key) VALUES ($1, $2, $3)`, [without.id, wrote, wrote.toLowerCase()]);
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  const find = async (user) => {
    await goto(admin, '/admin/users'); await settle(admin, 1500);
    await admin.getByPlaceholder(/بحث|ابحث/).first().fill(String(user.phone).slice(-8)); await admin.keyboard.press('Enter'); await settle(admin, 1500);
    return admin.locator('[data-testid="user-row"]:visible').first();
  };
  // a provider with a profession: the row names it
  let row = await find(withJob);
  check(`${label}: the row shows the profession`, (await row.getByTestId('user-professions-line').count()) === 1 && (await row.getByTestId('user-professions-line').innerText()).includes('🧰'), '');
  // ⋮ → تفاصيل
  await row.getByTestId('user-menu').click();
  check(`${label}: the ⋮ menu has «تفاصيل»`, await admin.getByTestId('user-menu-details').isVisible(), '');
  await admin.getByTestId('user-menu-details').click(); await settle(admin, 1200);
  const box = admin.getByTestId('user-details');
  check(`${label}: the details open`, await box.isVisible(), '');
  const text = await box.innerText();
  check(`${label}: the details show the account, the profession and the activity`, text.includes('الحساب') && text.includes('المهنة والخدمات') && text.includes('النشاط') && (await box.getByTestId('user-profession').count()) >= 1, '');
  await admin.screenshot({ path: `docs/user-details/${viewport}-details.png` });
  await admin.getByTestId('user-details-close').click(); await settle(admin, 400);
  // a provider with none: the row says so and what they wrote; the edit window too
  row = await find(without);
  const warn = await row.getByTestId('user-no-profession-line').innerText().catch(() => '');
  check(`${label}: a provider with no profession says so and shows what they wrote`, warn.includes('بلا مهنة') && warn.includes(wrote), warn);
  await row.getByTestId('user-menu').click(); await admin.getByTestId('user-menu-edit').click(); await settle(admin, 1500);
  check(`${label}: the edit window shows the same`, (await admin.getByTestId('edit-user-professions').innerText().catch(() => '')).includes('بلا مهنة'), '');
  await admin.screenshot({ path: `docs/user-details/${viewport}-edit.png` });
  check(`${label}: no page errors`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}
await close();
saveReport('ui-user-details');
process.exit(summary('UI user details').length ? 1 : 0);
