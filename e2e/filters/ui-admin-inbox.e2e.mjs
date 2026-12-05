// AYK-545: the administration's notification inbox: source, sender, content, date; what needs attention is marked and first;
// an answered one shows who answered and when and goes down. Mobile, tablet and desktop.
import { fixtures, connect, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
const me = (await api('/auth/me', { token: fixtures.adminToken })).data?.user || (await api('/auth/me', { token: fixtures.adminToken })).data || {};
let n = 40;
for (const viewport of wanted) {
  n += 1;
  const writer = fixtures.clients[n];
  const label = `UI admin inbox ${viewport}`;
  const text = `رسالة اختبار الصندوق ${viewport} ${Date.now()}`;
  const made = await api('/support', { token: writer.token, method: 'POST', body: { topic: 'support', body: text } });
  const ticket = made.data;
  check(`${label}: the member's message reached the administration (${made.status})`, made.status === 201 && !!ticket?.id, '');
  await sql(`INSERT INTO notifications (user_id, type, title, body, link, is_read, created_at) VALUES ($1, 'system', $2, 'تنبيه قراءة', '/admin/security', 1, CURRENT_TIMESTAMP + INTERVAL '2 hours')`, [me.id, `مقروء أحدث ${viewport}`]);
  const page = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(page, '/admin/notifications'); await settle(page, 1500);
  await page.getByTestId('admin-notifications').waitFor({ timeout: 30000 });
  const rowOf = () => page.getByTestId('admin-notification').filter({ hasText: text });
  check(`${label}: the message appears with its content`, (await rowOf().count()) === 1, '');
  const row = rowOf().first();
  check(`${label}: marked new`, (await row.getAttribute('data-state')) === 'new' && await row.getByTestId('admin-notification-dot').isVisible(), '');
  check(`${label}: its source is shown`, (await row.getByTestId('admin-notification-source').innerText()).includes('رسائل المستخدمين'), '');
  check(`${label}: its sender and full date are shown`, /من:/.test(await row.innerText()) && (await row.getByTestId('admin-notification-date').innerText()).length > 8, '');
  const states = await page.getByTestId('admin-notification').evaluateAll(list => list.map(el => el.getAttribute('data-state')));
  const firstRead = states.indexOf('read');
  check(`${label}: every new one comes before any read one`, firstRead === -1 || !states.slice(firstRead).includes('new'), states.join(','));
  const box = await row.boundingBox();
  check(`${label}: the row stays inside the screen`, !!box && box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1, JSON.stringify(box));
  await page.screenshot({ path: `docs/admin-inbox/${viewport}-new.png` });
  // only the unread
  await page.getByTestId('admin-notifications-tab-unread').click(); await settle(page, 800);
  const unreadStates = await page.getByTestId('admin-notification').evaluateAll(list => list.map(el => el.getAttribute('data-state')));
  check(`${label}: «غير المقروء» shows only new ones`, unreadStates.length > 0 && unreadStates.every(s => s === 'new'), unreadStates.join(','));
  // an administrator answers: who and when are shown, and it goes below the new ones
  const answered = await api(`/admin/support/${ticket.id}/messages`, { token: fixtures.adminToken, method: 'POST', body: { body: 'تم الرد من الإدارة' } });
  check(`${label}: the administrator answers (${answered.status})`, answered.status === 201, '');
  await page.getByTestId('admin-notifications-tab-all').click(); await settle(page, 1000);
  const after = rowOf().first();
  check(`${label}: it shows as answered`, (await after.getAttribute('data-state')) === 'answered', '');
  const reply = await after.getByTestId('admin-notification-reply').innerText();
  check(`${label}: who answered and what`, reply.includes('ردّ عليه') && reply.includes('تم الرد من الإدارة'), reply.slice(0, 80));
  await page.screenshot({ path: `docs/admin-inbox/${viewport}-answered.png` });
  await page.getByTestId('admin-notifications-tab-replied').click(); await settle(page, 800);
  check(`${label}: the «تم الرد» tab lists it`, (await rowOf().count()) === 1, '');
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
await close();
saveReport('ui-admin-inbox');
process.exit(summary('UI admin inbox').length ? 1 : 0);
