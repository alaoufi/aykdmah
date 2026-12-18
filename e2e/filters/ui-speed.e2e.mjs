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
await close();
saveReport('ui-speed');
process.exit(summary('UI speed').length ? 1 : 0);
