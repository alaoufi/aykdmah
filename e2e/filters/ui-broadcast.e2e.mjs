// AYK-530: the administration writes to providers (Arabic), the provider reads it in the app: its title, the rating stars, and no
// reply box when replies are off; the admin report shows who received it, read it and rated it. Computer and phone sizes.
import { fixtures, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

let n = 0;
for (const viewport of wanted) {
  n += 1;
  const provider = fixtures.providers[n];
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/broadcasts'); await settle(admin, 800);
  const label = `UI broadcast ${viewport}`;
  await admin.getByTestId('broadcast-form').waitFor({ timeout: 30000 });
  check(`${label}: send is off until the form is filled`, await admin.getByTestId('bc-send').isDisabled(), '');
  // the profession + region filter shows the count of those who match
  await admin.getByTestId('aud-filter').click();
  const regionOptions = await admin.getByTestId('bc-region').locator('option').count();
  check(`${label}: the region list is offered next to the profession`, regionOptions > 1, `options ${regionOptions}`);
  await admin.getByTestId('bc-region').selectOption({ index: 1 }); await settle(admin, 800);
  check(`${label}: choosing a region shows how many providers it reaches`, /سيصل إلى \d+ مقدم/.test(await admin.getByTestId('bc-count').innerText()), await admin.getByTestId('bc-count').innerText());
  await admin.getByTestId('aud-users').click();
  // one provider, found by phone
  const row = await api('/admin/broadcasts/providers?q=' + encodeURIComponent(String(provider.phone || '').slice(-8)), { token: fixtures.adminToken });
  const phone = String(provider.phone || '');
  await admin.getByTestId('bc-search').fill(phone.slice(-8)); await admin.getByTestId('bc-search-btn').click(); await settle(admin, 600);
  const hits = await admin.getByTestId('bc-found').count();
  check(`${label}: the search by phone finds the provider`, hits >= 1, `hits ${hits} (${row.status})`);
  await admin.getByTestId('bc-found').first().click(); await settle(admin, 500);
  await admin.getByTestId('bc-title').fill(`عنوان اختبار ${n}`);
  await admin.getByTestId('bc-body').fill('نص رسالة الاختبار للمقدم');
  check(`${label}: the count of recipients shows`, /سيصل إلى \d+ مقدم/.test(await admin.getByTestId('bc-count').innerText()), '');
  admin.once('dialog', d => d.accept());
  await admin.getByTestId('bc-send').click();
  await admin.getByRole('button', { name: /متابعة|تأكيد|نعم|إرسال/ }).last().click({ timeout: 3000 }).catch(() => {});
  await settle(admin, 1200);
  check(`${label}: the sent message is in the list`, (await admin.getByTestId('bc-row').count()) >= 1, await admin.getByTestId('bc-note').innerText().catch(() => 'no note'));
  // the provider reads it
  const mine = await api('/support', { token: provider.token });
  const ticket = (Array.isArray(mine.data) ? mine.data : mine.data?.data || []).find(t => t.topic === 'broadcast');
  check(`${label}: the provider has the message in their messages`, Boolean(ticket), JSON.stringify(mine.data).slice(0, 80));
  if (ticket) {
    const page = await openAs({ token: provider.token, viewport });
    await goto(page, `/support/${ticket.id}`); await settle(page, 1000);
    check(`${label}: the provider sees the title`, /عنوان اختبار/.test(await page.getByTestId('broadcast-title').innerText().catch(() => '')), '');
    check(`${label}: no reply box when replies are off`, (await page.getByTestId('support-reply').count()) === 0 && await page.getByTestId('broadcast-no-replies').isVisible(), '');
    await page.getByTestId('broadcast-star-4').click(); await settle(page, 600);
    check(`${label}: nothing runs past the edge`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, '');
    check(`${label}: no page errors (provider)`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.context().close();
    await goto(admin, '/admin/broadcasts'); await settle(admin, 800);
    await admin.getByTestId('bc-row').first().click(); await settle(admin, 600);
    const detail = await admin.getByTestId('broadcast-detail').innerText();
    check(`${label}: the report shows the recipient, that they read it and the 4-star rating`, detail.includes('★★★★☆') && !detail.includes('لم يقرأها'), detail.slice(0, 120));
  }
  check(`${label}: no page errors (admin)`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}
await close();
saveReport('ui-broadcast');
process.exit(summary('UI broadcast').length ? 1 : 0);
