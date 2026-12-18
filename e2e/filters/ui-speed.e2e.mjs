// AYK-567 (docs/SPEED_REVIEW.md): a profile photo is made small on the device before it is sent, and the footer no
// longer jumps when a page's content arrives. In the browser on three screen sizes, on the disposable test database.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const member = fixtures.clients[2];
const sql = await connect();

for (const viewport of wanted) {
  const label = `UI speed ${viewport}`;

  // ---- the photo: a large picture goes out as a small one ----
  const page = await openAs({ token: member.token, viewport });
  await goto(page, '/profile');
  await page.getByTestId('avatar-picker').waitFor({ timeout: 30000 });
  // a 1600×1600 noisy picture, as a phone camera would give (large as PNG)
  const big = Buffer.from((await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1600;
    const ctx = canvas.getContext('2d'); const image = ctx.createImageData(1600, 1600);
    for (let i = 0; i < image.data.length; i += 4) { image.data[i] = (i * 7) % 255; image.data[i + 1] = (i * 13) % 251; image.data[i + 2] = Math.floor(Math.random() * 255); image.data[i + 3] = 255; }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  })).split(',')[1], 'base64');
  const answered = page.waitForResponse(response => response.url().endsWith('/api/users/me/avatar'), { timeout: 30000 });
  await page.getByTestId('avatar-picker').locator('input[type="file"]').setInputFiles({ name: 'camera.png', mimeType: 'image/png', buffer: big });
  const response = await answered;
  await settle(page, 1200);
  check(`${label}: the picture chosen is large (${Math.round(big.length / 1024)} KB)`, big.length > 1024 * 1024, String(big.length));
  check(`${label}: the server accepted the photo`, response.status() >= 200 && response.status() < 300, String(response.status()));
  // what the server keeps, read back from the database's own record of the account and fetched as any viewer would
  const avatar = (await sql('SELECT avatar FROM users WHERE id = $1', [member.id]))[0]?.avatar;
  const kept = avatar ? await page.evaluate(async (url) => {
    const blob = await (await fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem('lsm_token')}` } })).blob();
    const bitmap = await createImageBitmap(blob);
    return { bytes: blob.size, w: bitmap.width, h: bitmap.height, type: blob.type };
  }, avatar).catch(error => ({ error: String(error) })) : null;
  check(`${label}: the kept photo is small (${kept?.bytes ? Math.round(kept.bytes / 1024) : '?'} KB, under 200 KB)`, Number(kept?.bytes) > 0 && kept.bytes < 200 * 1024, JSON.stringify({ avatar, kept }));
  check(`${label}: the kept photo is 400×400`, kept?.w === 400 && kept?.h === 400, JSON.stringify(kept));
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();

  // ---- the footer does not jump while the content loads ----
  for (const route of ['/', '/services', `/providers/${fixtures.providers?.[0]?.id || 1}`]) {
    const guest = await openAs({ viewport });
    await guest.addInitScript(() => {
      window.__shift = 0; window.__footerShift = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.hadRecentInput) continue;
          window.__shift += entry.value;
          if ((entry.sources || []).some(source => source.node?.closest?.('footer'))) window.__footerShift += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    // the answers arrive late, as on a weak connection, so a footer drawn early would be pushed down
    await guest.route('**/api/**', async (r) => { await new Promise(resolve => setTimeout(resolve, 350)); await r.continue(); });
    await goto(guest, route);
    await guest.locator('footer').first().waitFor({ state: 'attached', timeout: 30000 });
    await settle(guest, 3500);
    const shift = await guest.evaluate(() => ({ all: Number(window.__shift.toFixed(3)), footer: Number(window.__footerShift.toFixed(3)), top: Math.round(document.querySelector('footer').getBoundingClientRect().top + window.scrollY), screen: window.innerHeight }));
    check(`${label} ${route}: the footer starts below the first screen (${shift.top} ≥ ${shift.screen})`, shift.top >= shift.screen - 2, JSON.stringify(shift));
    check(`${label} ${route}: the footer's own jump is under 0.1 (${shift.footer})`, shift.footer < 0.1, JSON.stringify(shift));
    await guest.context().close();
  }
}
// ---- AYK-568: the photos saved before AYK-567 made small from the administration ----
{
  const viewport = wanted[0];
  const label = `UI avatar shrink ${viewport}`;
  const owner = fixtures.providers[3];
  // a large photo saved as before (a real 1600×1600 picture, stored at full size)
  const maker = await openAs({ viewport });
  await goto(maker, '/');
  const png = Buffer.from((await maker.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1600;
    const ctx = canvas.getContext('2d'); const image = ctx.createImageData(1600, 1600);
    for (let i = 0; i < image.data.length; i += 4) { image.data[i] = (i * 3) % 255; image.data[i + 1] = Math.floor(Math.random() * 255); image.data[i + 2] = (i * 11) % 253; image.data[i + 3] = 255; }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  })).split(',')[1], 'base64');
  await maker.context().close();
  const id = (await sql('SELECT gen_random_uuid()::text AS id'))[0].id;
  await sql("INSERT INTO uploaded_media (id, owner_id, scope, scope_id, filename, mime, size, data) VALUES ($1, $2, 'avatars', $3, 'camera.png', 'image/png', $4, $5)", [id, owner.id, owner.id, png.length, png]);
  await sql('UPDATE users SET avatar = $1 WHERE id = $2', [`/api/media/${id}`, owner.id]);

  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/maintenance');
  await admin.getByTestId('avatar-shrink-count').waitFor({ timeout: 30000 });
  const before = Number(await admin.getByTestId('avatar-shrink-count').getAttribute('data-count'));
  check(`${label}: the large photo is counted (${before})`, before >= 1, String(before));
  await admin.getByTestId('avatar-shrink-run').click();
  await admin.getByRole('button', { name: /تأكيد|موافق|نعم/ }).last().click();
  await admin.waitForFunction(() => { const p = document.querySelector('[data-testid="avatar-shrink-progress"]'); return p && Number(p.dataset.done) + Number(p.dataset.failed) >= 1 && !document.querySelector('[data-testid="avatar-shrink-run"][disabled]'); }, null, { timeout: 60000 });
  await settle(admin, 1200);
  const now = (await sql('SELECT u.avatar, m.size, m.mime FROM users u JOIN uploaded_media m ON u.avatar = \'/api/media/\' || m.id::text WHERE u.id = $1', [owner.id]))[0];
  check(`${label}: the account now points to a new, small photo (${Math.round(Number(now?.size) / 1024)} KB)`, now && now.avatar !== `/api/media/${id}` && Number(now.size) < 200 * 1024 && now.mime === 'image/jpeg', JSON.stringify(now));
  check(`${label}: the old file is kept`, (await sql('SELECT id FROM uploaded_media WHERE id = $1', [id])).length === 1, '');
  const failed = Number(await admin.getByTestId('avatar-shrink-progress').getAttribute('data-failed'));
  check(`${label}: no photo failed`, failed === 0, (await admin.getByTestId('avatar-shrink-progress').innerText()).slice(0, 300));
  const after = Number(await admin.getByTestId('avatar-shrink-count').getAttribute('data-count').catch(() => '0'));
  check(`${label}: the list is now empty (${after})`, after === 0, String(after));
  check(`${label}: no page errors`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
}
// ---- AYK-571: the Saudi Business Center badge on every page: the guest's and member's pages and the provider's ----
for (const viewport of wanted) {
  const label = `UI sbc badge ${viewport}`;
  const pages = [
    [null, ['/', '/services', '/guide']],
    [fixtures.clients[1].token, ['/', '/my-requests', '/profile']],
    [fixtures.providers[1].token, ['/provider', '/provider/tasks', '/provider/clients', '/provider/services']],
  ];
  for (const [token, routes] of pages) {
    const page = await openAs({ token, viewport });
    for (const route of routes) {
      await goto(page, route);
      await page.getByTestId('sbc-badge').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const box = await page.getByTestId('sbc-badge').boundingBox().catch(() => null);
      const size = page.viewportSize();
      const onTop = box ? await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-testid="sbc-badge"]')), { x: box.x + box.width / 2, y: box.y + box.height / 2 }) : false;
      check(`${label} ${token ? 'member' : 'guest'} ${route}: the badge is on screen and not covered`, Boolean(box) && box.y >= 0 && box.y + box.height <= size.height && box.x >= 0 && box.x + box.width <= size.width && onTop, JSON.stringify(box));
    }
    check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.context().close();
  }
}
await close();
saveReport('ui-speed');
process.exit(summary('UI speed').length ? 1 : 0);
