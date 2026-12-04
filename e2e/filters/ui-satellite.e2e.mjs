// AYK-542: the pick-on-map window has a satellite switch (Esri aerial photos + names) so the pin can go on the exact door.
import { fixtures, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

let n = 20;
for (const viewport of wanted) {
  n += 1;
  const client = fixtures.clients[n];
  const label = `UI satellite ${viewport}`;
  const page = await openAs({ token: client.token, viewport });
  const tiles = [];
  page.on('request', r => { if (r.url().includes('server.arcgisonline.com')) tiles.push(r.url()); });
  await goto(page, '/requests/new'); await settle(page, 1500);
  const open = page.getByTestId('request-location-map');
  await open.waitFor({ timeout: 30000 }).catch(() => {});
  if (!(await open.count())) { check(`${label}: the map button exists`, false, ''); await page.context().close(); continue; }
  await open.click(); await settle(page, 1500);
  const toggle = page.getByTestId('map-satellite-toggle');
  check(`${label}: the switch is visible`, await toggle.isVisible(), '');
  check(`${label}: no aerial tiles before pressing`, tiles.length === 0, String(tiles.length));
  const box = await toggle.boundingBox(); const view = page.viewportSize();
  check(`${label}: the switch is inside the screen`, !!box && box.x >= 0 && box.x + box.width <= view.width, JSON.stringify(box));
  await toggle.click(); await settle(page, 2500);
  check(`${label}: it is pressed`, (await toggle.getAttribute('aria-pressed')) === 'true', '');
  check(`${label}: aerial photos and names are requested`, tiles.some(u => u.includes('World_Imagery')) && tiles.some(u => u.includes('World_Boundaries_and_Places')), String(tiles.length));
  await page.screenshot({ path: `docs/satellite/${viewport}-satellite.png` });
  await toggle.click(); await settle(page, 800);
  check(`${label}: back to the street map`, (await toggle.getAttribute('aria-pressed')) === 'false', '');
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
await close();
saveReport('ui-satellite');
process.exit(summary('UI satellite').length ? 1 : 0);
