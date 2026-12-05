// AYK-543: on the request page the «open in Google Maps» link sits on its own line and never overlaps the next row.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
let n = 30;
for (const viewport of wanted) {
  n += 1;
  const client = fixtures.clients[n];
  const label = `UI request maps ${viewport}`;
  const request = (await sql(`SELECT id FROM requests WHERE client_id = $1 AND deleted_at IS NULL ORDER BY id LIMIT 1`, [client.id]))[0];
  if (!request) { check(`${label}: a fixture request exists`, false, `client ${client.id}`); continue; }
  await sql(`UPDATE requests SET latitude = 26.3260, longitude = 43.9750 WHERE id = $1`, [request.id]);
  const page = await openAs({ token: client.token, viewport });
  await goto(page, `/requests/${request.id}`); await settle(page, 1500);
  const link = page.getByTestId('request-maps');
  check(`${label}: the link exists`, (await link.count()) === 1, '');
  if (await link.count()) {
    const box = await link.boundingBox();
    const next = await page.locator('div:has(> strong)', { hasText: /💰/ }).first().boundingBox();
    check(`${label}: the link does not overlap the budget row`, !!box && !!next && (box.x + box.width <= next.x + 1 || next.x + next.width <= box.x + 1 || box.y + box.height <= next.y + 1 || next.y + next.height <= box.y + 1), JSON.stringify({ box, next }));
    check(`${label}: the link is inside the screen`, !!box && box.x >= 0 && box.x + box.width <= page.viewportSize().width, JSON.stringify(box));
    await page.screenshot({ path: `docs/satellite/request-maps-${viewport}.png` });
  }
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
await close();
saveReport('ui-request-maps');
process.exit(summary('UI request maps').length ? 1 : 0);
