// AYK-531: «not yet» asks what is blocking the work, and a rating under five stars asks why; the answers reach the administration.
import { fixtures, connect, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
let n = 10;
for (const viewport of wanted) {
  n += 1;
  const client = fixtures.clients[n];
  const request = (await sql(`SELECT id FROM requests WHERE client_id = $1 AND status = 'open' AND deleted_at IS NULL ORDER BY id LIMIT 1`, [client.id]))[0];
  const provider = fixtures.providers[n];
  const label = `UI why ${viewport}`;
  if (!request) { check(`${label}: a fixture request exists`, false, `client ${client.id}`); continue; }
  const agreed = await api(`/requests/${request.id}/agree`, { token: client.token, method: 'POST', body: { provider_id: provider.id } });
  const started = await api(`/requests/${request.id}/status`, { token: provider.token, method: 'PUT', body: { status: 'in_progress' } });
  check(`${label}: agreed and started (${agreed.status}/${started.status})`, agreed.status === 200 && started.status === 200, '');
  const page = await openAs({ token: client.token, viewport });
  await goto(page, `/requests/${request.id}`); await settle(page, 1000);
  await page.getByTestId('flow-no').click(); await settle(page, 400);
  check(`${label}: «not yet» opens the question about what blocks it`, await page.getByTestId('flow-blocked-form').isVisible(), '');
  check(`${label}: the send button waits for an answer`, await page.getByTestId('flow-blocked-send').isDisabled(), '');
  await page.getByTestId('flow-blocked-text').fill('المقدم لم يحضر في الموعد');
  await page.getByTestId('flow-blocked-send').click(); await settle(page, 1000);
  const said = await sql(`SELECT m.from_admin, m.body FROM support_messages m JOIN support_tickets t ON t.id = m.ticket_id WHERE t.user_id = $1 AND t.request_id = $2 ORDER BY m.id`, [client.id, request.id]);
  check(`${label}: the administration asked, and the answer is kept for it`, said.some(m => Number(m.from_admin) === 1) && said.some(m => Number(m.from_admin) === 0 && m.body.includes('لم يحضر')), JSON.stringify(said).slice(0, 100));
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  // under five stars the review asks why
  await api(`/requests/${request.id}/status`, { token: client.token, method: 'PUT', body: { status: 'completed' } });
  await goto(page, `/requests/${request.id}/review`); await settle(page, 1000);
  check(`${label}: five stars: no «why» box`, (await page.getByTestId('review-low-reason').count()) === 0, '');
  await page.locator('.stars span').nth(2).click(); await settle(page, 300);
  check(`${label}: three stars: the «why» box appears`, await page.getByTestId('review-low-reason').isVisible(), '');
  await page.getByRole('button', { name: /نشر|إرسال|submit/i }).last().click(); await settle(page, 600);
  check(`${label}: it cannot be sent without the reason`, (await page.getByTestId('review-published').count()) === 0, '');
  await page.getByTestId('review-low-reason').fill('الخدمة تأخرت كثيرًا');
  await page.getByRole('button', { name: /نشر|إرسال|submit/i }).last().click(); await settle(page, 1200);
  check(`${label}: with the reason it is published`, await page.getByTestId('review-published').isVisible().catch(() => false), '');
  const stored = (await sql(`SELECT low_rating_reason FROM reviews WHERE request_id = $1`, [request.id]))[0];
  check(`${label}: the reason is kept`, stored?.low_rating_reason === 'الخدمة تأخرت كثيرًا', JSON.stringify(stored));
  await page.context().close();
}
await close();
saveReport('ui-why');
process.exit(summary('UI why').length ? 1 : 0);
