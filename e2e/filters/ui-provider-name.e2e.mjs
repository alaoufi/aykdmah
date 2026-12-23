// AYK-555 (the owner: «تعديل المهنة لمقدم الخدمة من الإدارة، وفصل الاسم عن المهنة في الإدارة وملف مقدم الخدمة وعند التسجيل»), in the browser on
// three screen sizes: the administration edits a provider's profession; the provider's page shows the name and the profession on separate lines;
// the provider's own form has no «اسم النشاط» box; and a provider signs up with the name and the profession as separate fields.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
const phone = () => `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const servicesOfCategory = async categoryId => (await sql(`SELECT s.id FROM services s JOIN categories c ON c.id = s.category_id WHERE s.category_id = $1 AND s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL ORDER BY s.id`, [categoryId])).map(r => Number(r.id));
const categoriesWithServices = async () => (await sql(`SELECT DISTINCT s.category_id FROM services s JOIN categories c ON c.id = s.category_id WHERE s.is_active = 1 AND s.deleted_at IS NULL AND c.is_active = 1 AND c.deleted_at IS NULL ORDER BY s.category_id`)).map(r => Number(r.category_id));
const withCategories = await categoriesWithServices();
// providers that anyone can open (active, not blocked, not hidden), so the page and the lists show them
const visibleIds = new Set((await sql(`SELECT u.id FROM users u JOIN provider_profiles pp ON pp.user_id = u.id WHERE u.id = ANY($1::int[]) AND u.is_active = 1 AND u.is_blocked = 0
  AND u.deleted_at IS NULL AND u.hidden_at IS NULL AND pp.hidden_at IS NULL`, [fixtures.providers.map(p => p.id)])).map(r => Number(r.id)));
const open = fixtures.providers.filter(p => visibleIds.has(Number(p.id)));

let k = 0;
for (const viewport of wanted) {
  k += 1;
  const label = `UI provider name ${viewport}`;
  const target = open[open.length - 10 - k];
  const start = withCategories[0];
  const startServices = await servicesOfCategory(start);
  await sql(`UPDATE users SET full_name = $2 WHERE id = $1`, [target.id, `سعود المطيري ${viewport}`]);
  await sql(`UPDATE provider_profiles SET business_name = 'سباك محترف', category_id = $2, service_ids = $3::jsonb WHERE user_id = $1`, [target.id, start, JSON.stringify(startServices)]);

  // 1. the provider's public page: the name on one line, the profession on its own line (the old business name is not shown)
  const guest = await openAs({ token: fixtures.clients[20 + k].token, viewport });
  await goto(guest, `/providers/${target.id}`);
  await guest.getByTestId('provider-name').waitFor({ timeout: 30000 }).catch(async () => { console.log(`DEBUG ${label}: ${guest.url()} errors=${JSON.stringify(guest.errors.slice(0, 2))} body=${(await guest.locator('body').innerText()).slice(0, 300).replace(/\n/g, ' | ')}`); throw new Error('provider page did not render'); });
  await settle(guest, 800);
  const name = await guest.getByTestId('provider-name').innerText();
  const jobs = await guest.getByTestId('provider-professions').innerText().catch(() => '');
  check(`${label}: the page shows the person's name`, name.trim() === `سعود المطيري ${viewport}`, name);
  check(`${label}: the old business name is not the name`, !name.includes('سباك'), name);
  check(`${label}: the profession is on its own line`, jobs.includes('🛠️') && jobs.trim().length > 3 && !name.includes(jobs.replace('🛠️', '').trim()), jobs);
  if (process.env.SHOTS_DIR) await guest.screenshot({ path: `${process.env.SHOTS_DIR}/provider-page-${viewport}.png` });
  check(`${label}: no page errors (page)`, guest.errors.length === 0, guest.errors.slice(0, 2).join(' | '));
  await guest.context().close();

  // 2. the provider's own form has no «اسم النشاط» box
  const own = await openAs({ token: target.token, viewport });
  await goto(own, '/profile'); await settle(own, 2500);
  check(`${label}: the provider form has no «اسم النشاط» box`, (await own.getByText('اسم النشاط', { exact: true }).count()) === 0, '');
  check(`${label}: the provider form is there`, (await own.locator('#provider').count()) === 1, '');
  await own.context().close();

  // 3. the administration: the providers list shows the name and the profession apart; the users edit window changes the profession
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/providers'); await settle(admin, 2000);
  await admin.getByPlaceholder(/بحث|ابحث/).first().fill(String(target.phone).slice(-8)); await admin.keyboard.press('Enter'); await settle(admin, 1500);
  const card = admin.locator('[data-testid="provider-professions-line"]:visible').first();
  check(`${label}: the providers list shows the profession on its own line`, (await card.count()) === 1 && (await card.innerText()).includes('🧰'), '');
  await goto(admin, '/admin/users'); await settle(admin, 1500);
  await admin.getByPlaceholder(/بحث|ابحث/).first().fill(String(target.phone).slice(-8)); await admin.keyboard.press('Enter'); await settle(admin, 1500);
  const row = admin.locator('[data-testid="user-row"]:visible').first();
  await row.getByTestId('user-menu').click(); await admin.getByTestId('user-menu-edit').click(); await settle(admin, 1500);
  check(`${label}: the edit window has «تعديل المهنة والخدمات»`, await admin.getByTestId('profession-edit-open').isVisible(), '');
  await admin.getByTestId('profession-edit-open').click(); await settle(admin, 800);
  const editor = admin.getByTestId('profession-editor');
  check(`${label}: the editor lists the professions without the «لم أجد مهنتي» box`, (await editor.locator('[data-professions-picker] button[aria-pressed]').count()) >= 2 && (await editor.locator('[data-testid^="profession-suggest"]').count()) === 0, '');
  await editor.locator('[data-professions-picker] button[aria-pressed="true"]').first().waitFor({ timeout: 15000 });
  for (let i = 0; i < 5 && (await editor.locator('[data-professions-picker] button[aria-pressed="true"]').count()); i += 1) {
    await editor.locator('[data-professions-picker] button[aria-pressed="true"]').first().click(); await settle(admin, 250);
  }
  check(`${label}: with nothing chosen the save button waits`, await editor.getByTestId('profession-edit-save').isDisabled(), '');
  const nextName = (await sql(`SELECT name_ar FROM categories WHERE id = $1`, [withCategories[1]]))[0].name_ar;
  const chosenName = nextName;
  await editor.locator('[data-professions-picker] button[aria-pressed]').filter({ hasText: nextName }).first().click(); await settle(admin, 800);
  await editor.getByTestId('profession-edit-save').click(); await settle(admin, 600);
  await admin.getByRole('button', { name: /تأكيد|موافق|نعم/ }).last().click(); await settle(admin, 1500);
  if (process.env.SHOTS_DIR) await admin.screenshot({ path: `${process.env.SHOTS_DIR}/admin-edit-${viewport}.png` });
  const saved = (await sql(`SELECT category_id, service_ids FROM provider_profiles WHERE user_id = $1`, [target.id]))[0];
  const savedIds = (saved.service_ids || []).map(Number);
  check(`${label}: the profession was changed in the database (${chosenName})`, JSON.stringify([...savedIds].sort((x, y) => x - y)) === JSON.stringify(await servicesOfCategory(withCategories[1])) && Number(saved.category_id) === withCategories[1], JSON.stringify(savedIds));
  check(`${label}: the edit window shows the new profession`, (await admin.getByTestId('edit-user-professions').innerText()).includes('🧰'), '');
  // 3b. AYK-556 (the owner: «في المهن كيف أضيف مهنة فرعية»): the professions page has the way to add a sub-profession (a service)
  await goto(admin, '/admin/categories'); await settle(admin, 2000);
  const catRow = admin.getByTestId('category-row').first();
  const catName = (await catRow.locator('span.font-bold').first().innerText()).trim();
  await catRow.locator('button[aria-expanded]').first().click(); await settle(admin, 600);
  check(`${label}: the profession row has «إضافة خدمة فرعية»`, await catRow.getByTestId('add-sub-service').isVisible(), '');
  await catRow.getByTestId('add-sub-service').click(); await settle(admin, 900);
  const picked = await admin.evaluate(() => [...document.querySelectorAll('select')].map(el => el.selectedOptions[0]?.textContent?.trim()).filter(Boolean));
  check(`${label}: it opens the new service with this profession already chosen (${catName})`, picked.some(text => text.includes(catName) || catName.includes(text)), JSON.stringify(picked));
  await admin.keyboard.press('Escape'); await settle(admin, 500);
  await goto(admin, '/admin/categories'); await settle(admin, 1800);
  await admin.getByTestId('category-row').first().getByTestId('row-menu').click(); await admin.getByRole('menuitem', { name: /تعديل/ }).first().click(); await settle(admin, 900);
  check(`${label}: the profession's edit window shows its sub-professions and the add button`, await admin.getByTestId('category-sub-services').isVisible() && await admin.getByTestId('category-add-sub-service').isVisible(), '');
  await admin.getByTestId('category-add-sub-service').click(); await settle(admin, 900);
  check(`${label}: from the edit window the new-service form opens`, (await admin.evaluate(() => [...document.querySelectorAll('select')].map(el => el.selectedOptions[0]?.textContent?.trim()).filter(Boolean))).some(text => text.includes(catName) || catName.includes(text)), '');
  if (process.env.SHOTS_DIR) await admin.screenshot({ path: `${process.env.SHOTS_DIR}/sub-service-${viewport}.png` });
  check(`${label}: no page errors (administration)`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}

// 4. sign-up: the name and the profession are separate fields, both needed
for (const viewport of wanted) {
  const label = `UI provider signup ${viewport}`;
  // earlier suites sign in many times from this one address; the sign-up throttle (20 per 15 minutes) is not what is tested here
  await sql(`DELETE FROM auth_rate_limits`).catch(() => {});
  const page = await openAs({ viewport });
  const number = phone();
  await goto(page, '/register'); await settle(page, 1500);
  await page.getByTestId('register-form').waitFor({ timeout: 30000 });
  await page.locator('#register-phone').fill(number);
  await page.locator('input[type="password"]').first().fill('Pass1234');
  await page.locator('#register-phone').blur(); await settle(page, 1200);
  if (await page.getByTestId('register-submit').isDisabled()) console.log(`DEBUG ${label}: submit disabled; phone=${await page.locator('#register-phone').inputValue()} form=${(await page.getByTestId('register-form').innerText()).slice(0, 300).replace(/\n/g, ' | ')}`);
  await page.locator('input[type="password"]').first().press('Enter'); await settle(page, 2500); // (a banner can sit over the button)
  const welcome = await page.getByTestId('register-welcome').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check(`${label}: the account is created and the type question appears`, welcome, '');
  if (!welcome) { console.log(`DEBUG ${label}: ${page.url()} errors=${JSON.stringify(page.errors.slice(0, 2))} form=${(await page.locator('body').innerText()).slice(0, 400).replace(/\n/g, ' | ')}`); await page.context().close(); continue; }
  await page.getByTestId('register-become-provider').click(); await settle(page, 1000);
  check(`${label}: the provider step has a name box of its own`, await page.getByTestId('register-full-name').isVisible(), '');
  check(`${label}: the send button waits for the name and a profession`, await page.getByTestId('register-provider-send').isDisabled(), '');
  await page.locator('#register-full-name').fill('سعود المطيري');
  check(`${label}: a name alone is not enough`, await page.getByTestId('register-provider-send').isDisabled(), '');
  await page.locator('[data-professions-picker] button[aria-pressed="false"]').first().click(); await settle(page, 800);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/signup-step-${viewport}.png` });
  check(`${label}: the name and a profession together enable it`, await page.getByTestId('register-provider-send').isEnabled(), '');
  await page.locator('#register-full-name').fill('');
  check(`${label}: a profession without the name is not enough`, await page.getByTestId('register-provider-send').isDisabled(), '');
  await page.locator('#register-full-name').fill('سعود المطيري'); await settle(page, 200);
  // AYK-575 (the owner: «الصحيح اتمام التسجيل، والرسالة تم تسجيلك بنجاح»)
  const buttonText = (await page.getByTestId('register-provider-send').innerText()).trim();
  check(`${label}: the last button says «إتمام التسجيل»`, buttonText === 'إتمام التسجيل', `«${buttonText}»`);
  await page.getByTestId('register-provider-send').click();
  const done = (await page.getByTestId('flash').first().innerText({ timeout: 10000 }).catch(() => '')).trim();
  check(`${label}: the message says «تم تسجيلك بنجاح»`, done.includes('تم تسجيلك بنجاح'), `«${done}»`);
  await settle(page, 2000);
  const row = (await sql(`SELECT u.role, u.full_name, pp.business_name, pp.service_ids FROM users u LEFT JOIN provider_profiles pp ON pp.user_id = u.id WHERE u.phone LIKE $1`, [`%${number.slice(-9)}`]))[0];
  check(`${label}: the account is a provider named «سعود المطيري»`, row?.role === 'provider' && row?.full_name === 'سعود المطيري', JSON.stringify(row));
  check(`${label}: the profession is chosen apart from the name`, (row?.service_ids || []).length > 0 && !row?.business_name, JSON.stringify(row));
  check(`${label}: no page errors (sign-up)`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
// 5. AYK-556: sign-up with a profession that is not in the list («إضافة مهنة غير مدرجة»): the provider is named, the profession is sent to the administration
for (const viewport of wanted) {
  const label = `UI provider signup unlisted ${viewport}`;
  await sql(`DELETE FROM auth_rate_limits`).catch(() => {});
  const page = await openAs({ viewport });
  const number = phone();
  const unlisted = `مهنة غير مدرجة ${viewport} ${Date.now() % 100000}`;
  await goto(page, '/register'); await settle(page, 1500);
  await page.getByTestId('register-form').waitFor({ timeout: 30000 });
  await page.locator('#register-phone').fill(number);
  await page.locator('input[type="password"]').first().fill('Pass1234');
  await page.locator('#register-phone').blur(); await settle(page, 1200);
  await page.locator('input[type="password"]').first().press('Enter'); await settle(page, 2500);
  const welcome = await page.getByTestId('register-welcome').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check(`${label}: the account is created`, welcome, '');
  if (!welcome) { await page.context().close(); continue; }
  await page.getByTestId('register-become-provider').click(); await settle(page, 1000);
  await page.locator('#register-full-name').fill('عبدالله العتيبي');
  check(`${label}: a name alone is not enough`, await page.getByTestId('register-provider-send').isDisabled(), '');
  await page.getByTestId('profession-suggest-open').scrollIntoViewIfNeeded(); await page.getByTestId('profession-suggest-open').click(); await settle(page, 400);
  await page.getByTestId('profession-suggest-name').fill(unlisted);
  await page.getByTestId('profession-suggest-send').click(); await settle(page, 1500);
  check(`${label}: the profession is sent to the administration`, (await sql(`SELECT status FROM profession_suggestions WHERE name = $1`, [unlisted]))[0]?.status === 'pending', '');
  check(`${label}: the name and the sent profession together enable finishing`, await page.getByTestId('register-provider-send').isEnabled(), '');
  await page.getByTestId('register-provider-send').click(); await settle(page, 2500);
  const row = (await sql(`SELECT u.role, u.full_name FROM users u WHERE u.phone LIKE $1`, [`%${number.slice(-9)}`]))[0];
  check(`${label}: the account is a provider with its own name`, row?.role === 'provider' && row?.full_name === 'عبدالله العتيبي', JSON.stringify(row));
  const waiting = (await sql(`SELECT COUNT(*) AS n FROM profession_suggestions WHERE name = $1 AND status = 'pending'`, [unlisted]))[0];
  check(`${label}: the profession is kept once for the administration`, Number(waiting.n) === 1, JSON.stringify(waiting));
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
await close();
saveReport('ui-provider-name');
process.exit(summary('UI provider name').length ? 1 : 0);
