// AYK-550: the administration's «الصيانة الدورية» page: empty at first, «افحص الآن» runs every check and shows them with green / amber / red,
// the cleanup and the history. Mobile, tablet and desktop.
import { fixtures, connect, check, summary, saveReport } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const sql = await connect();
let first = true;
for (const viewport of wanted) {
  const label = `UI maintenance ${viewport}`;
  if (first) await sql('DELETE FROM maintenance_runs');
  const admin = await openAs({ adminToken: fixtures.adminToken, viewport });
  await goto(admin, '/admin/maintenance'); await settle(admin, 1500);
  await admin.getByTestId('admin-maintenance').waitFor({ timeout: 30000 });
  if (first) check(`${label}: before any run the page says so`, await admin.getByTestId('maintenance-empty').isVisible(), '');
  await admin.getByTestId('maintenance-run').click();
  await admin.getByTestId('maintenance-totals').waitFor({ timeout: 90000 });
  await settle(admin, 800);
  const checks = admin.getByTestId('maintenance-check');
  const total = await checks.count();
  check(`${label}: every check is listed (${total})`, total >= 20, String(total));
  for (const group of ['links', 'stats', 'data']) check(`${label}: the ${group} group shows`, await admin.getByTestId(`maintenance-${group}`).isVisible(), '');
  const statuses = await checks.evaluateAll(list => list.map(el => el.getAttribute('data-status')));
  check(`${label}: every check is green, amber or red`, statuses.every(s => ['ok', 'warn', 'fail'].includes(s)), statuses.join(','));
  const text = await admin.getByTestId('admin-maintenance').innerText();
  check(`${label}: the verification SMS (OTP) is among the links`, text.includes('رابط مزوّد الرسائل') && text.includes('وصول رموز التحقق') && text.includes('نص رسالة التحقق'), '');
  check(`${label}: the cleanup is listed`, (await admin.getByTestId('maintenance-cleaned').innerText()).includes('رموز التحقق'), '');
  check(`${label}: the history has the run`, (await admin.getByTestId('maintenance-history').locator('li').count()) >= 1, '');
  const box = await admin.getByTestId('maintenance-totals').boundingBox();
  check(`${label}: nothing runs outside the screen`, !!box && box.x >= 0 && box.x + box.width <= admin.viewportSize().width + 1, JSON.stringify(box));
  await admin.screenshot({ path: `docs/maintenance/${viewport}.png` });
  check(`${label}: no page errors`, admin.errors.length === 0, admin.errors.slice(0, 2).join(' | '));
  await admin.context().close();
  first = false;
}
await close();
saveReport('ui-maintenance');
process.exit(summary('UI maintenance').length ? 1 : 0);
