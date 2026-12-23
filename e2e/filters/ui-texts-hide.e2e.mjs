// AYK-552: «نصوص الموقع» can hide a line of the site (here the footer's «موقع أي خدمة فرع من موقع تربح») and show it again; the text
// stays saved, the hiding reaches visitors, and the administration's page marks the hidden line. Three screen sizes.
import { fixtures, connect, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
const KEY = 'footer.branch_of_before';
const headers = { 'X-Ayk-Scope': 'admin' };
await sql(`DELETE FROM ui_text_hidden`);

for (const viewport of wanted) {
  const label = `UI texts hide ${viewport}`;
  // the visitor sees the line
  let guest = await openAs({ viewport });
  await goto(guest, '/'); await guest.getByTestId('member-counts').waitFor({ state: 'attached', timeout: 30000 }); await settle(guest, 500);
  check(`${label}: the footer line shows before hiding`, (await guest.getByTestId('footer-branch-line').count()) === 1, '');
  await guest.context().close();

  // the administrator hides it from the page
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/texts'); await admin.getByTestId('texts-search').waitFor({ timeout: 30000 });
  await admin.getByTestId('texts-search').fill(KEY); await settle(admin, 500);
  const row = admin.getByTestId('text-row').filter({ has: admin.locator(`[data-key="${KEY}"]`) }).first();
  // AYK-563: the row shows where the text is, in Arabic, and never its internal English name.
  const place = await row.getByTestId('text-place').innerText();
  check(`${label}: the row says where the text shows, without the internal name (${place})`, /[\u0600-\u06FF]/.test(place) && !(await row.innerText()).includes(KEY), place);
  check(`${label}: the row has a hide button`, (await row.getByTestId('text-hide').count()) === 1, '');
  await row.getByTestId('text-hide').click(); await settle(admin, 300);
  await admin.getByRole('button', { name: /تأكيد|موافق|نعم/ }).last().click(); await settle(admin, 900);
  check(`${label}: the row is marked hidden`, (await row.getByTestId('text-hidden-badge').count()) === 1 && (await row.getAttribute('data-hidden')) === 'true', '');
  const stored = await sql(`SELECT text_key FROM ui_text_hidden`);
  check(`${label}: the database holds the hidden line`, stored.length === 1 && stored[0].text_key === KEY, JSON.stringify(stored));
  const list = await api('/admin/texts/hidden', { token: fixtures.adminToken, headers });
  check(`${label}: the admin list has it`, Array.isArray(list.data) && list.data.includes(KEY), JSON.stringify(list.data));
  const publicTexts = await api('/texts/ar');
  check(`${label}: visitors are told (public texts)`, Array.isArray(publicTexts.data?.__hidden) && publicTexts.data.__hidden.includes(KEY), JSON.stringify(publicTexts.data).slice(0, 80));
  await admin.getByTestId('texts-hidden-only').check(); await settle(admin, 300);
  check(`${label}: «hidden only» lists just the hidden lines`, (await admin.getByTestId('text-row').count()) === 1, String(await admin.getByTestId('text-row').count()));
  check(`${label}: no sideways scrolling in the administration`, await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '');
  if (process.env.SHOTS_DIR) await admin.screenshot({ path: `${process.env.SHOTS_DIR}/texts-hide-${viewport}.png` });
  await admin.getByTestId('texts-hidden-only').uncheck(); await settle(admin, 300);
  check(`${label}: no page errors (administration)`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));

  // the visitor no longer sees it (a new visit reads the texts again)
  guest = await openAs({ viewport });
  await goto(guest, '/'); await guest.getByTestId('member-counts').waitFor({ state: 'attached', timeout: 30000 }); await settle(guest, 1500);
  check(`${label}: the footer line is gone for the visitor`, (await guest.getByTestId('footer-branch-line').count()) === 0, '');
  check(`${label}: the rest of the footer stays`, (await guest.getByTestId('member-counts').count()) === 1, '');
  check(`${label}: no page errors (visitor)`, guest.errors.length === 0, guest.errors.slice(0, 2).join(' | '));
  await guest.context().close();

  // shown again
  await row.getByTestId('text-hide').click(); await settle(admin, 300);
  await admin.getByRole('button', { name: /تأكيد|موافق|نعم/ }).last().click(); await settle(admin, 900);
  check(`${label}: shown again in the administration`, (await row.getAttribute('data-hidden')) === 'false', '');
  check(`${label}: the database holds no hidden line`, (await sql(`SELECT text_key FROM ui_text_hidden`)).length === 0, '');
  guest = await openAs({ viewport });
  await goto(guest, '/'); await guest.getByTestId('member-counts').waitFor({ state: 'attached', timeout: 30000 }); await settle(guest, 1500);
  check(`${label}: the footer line is back for the visitor`, (await guest.getByTestId('footer-branch-line').count()) === 1, '');
  await guest.context().close(); await admin.context().close();
}
await close();
saveReport('ui-texts-hide');
process.exit(summary('UI texts hide').length ? 1 : 0);
