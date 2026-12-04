// AYK-527: the «الرسائل النصية» tab of the admin settings: choosing a provider fills its set-up, saving sends the set-up and the key,
// and the key is never shown again (only its last four characters). Computer and phone sizes.
import fs from 'node:fs';
import { fixtures, check, summary, saveReport, api } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const KEY = 'TESTKEY-ABCD-1234-wxyz';
for (const viewport of wanted) {
  const page = await openAs({ adminToken: fixtures.adminToken, viewport });
  let sent = null;
  page.on('request', req => { if (req.method() === 'PUT' && req.url().includes('/admin/sms-account')) sent = req.postData(); });
  await goto(page, '/admin/settings'); await settle(page, 800);
  const tab = page.getByRole('button', { name: 'الرسائل النصية' }).first();
  await tab.waitFor({ timeout: 30000 }); await tab.click(); await settle(page, 500);
  const label = `UI sms account ${viewport}`;
  check(`${label}: starts on the server set-up`, /إعداد الخادم/.test(await page.getByTestId('sms-status').innerText()), '');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${viewport}-before.png`, fullPage: true });
  // AYK-528: the link indicator, the outage table, the manual check (no provider is set yet: nothing to probe)
  check(`${label}: the link indicator and the outage table are shown`, await page.getByTestId('sms-health-status').isVisible() && await page.getByTestId('sms-outages').isVisible(), '');
  await page.getByTestId('sms-health-check').click(); await settle(page, 800);
  check(`${label}: «اختبار الربط الآن» answers`, await page.getByTestId('sms-health').getByRole('status').isVisible(), '');
  // AYK-540: the test-send card: sender, phone, text; the button waits for a phone; with nothing sending yet the reason is shown in Arabic
  check(`${label}: the test-send card has the sender, phone and text fields`, await page.getByTestId('sms-test-sender').isVisible() && await page.getByTestId('sms-test-phone').isVisible() && await page.getByTestId('sms-test-text').isVisible(), '');
  check(`${label}: the test button waits for a phone`, await page.getByTestId('sms-test-go').isDisabled(), '');
  await page.getByTestId('sms-test-sender').fill('aykdmh.sa');
  await page.getByTestId('sms-test-phone').fill('0512345678');
  await page.getByTestId('sms-test-go').click(); await settle(page, 900);
  check(`${label}: the test answers with its reason in Arabic`, /لا يوجد مزوّد رسائل مفعّل/.test(await page.getByTestId('sms-test-note').innerText()), await page.getByTestId('sms-test-note').innerText());
  await page.getByTestId('sms-provider').selectOption('unifonic');
  check(`${label}: choosing Unifonic fills its address`, (await page.getByTestId('sms-url').inputValue()).includes('el.cloud.unifonic.com'), await page.getByTestId('sms-url').inputValue());
  await page.getByTestId('sms-provider').selectOption('custom');
  check(`${label}: «custom» opens the advanced part`, await page.getByTestId('sms-advanced').evaluate(el => el.open), '');
  await page.getByTestId('sms-provider').selectOption('taqnyat');
  await page.getByTestId('sms-sender').fill('AnyService');
  // AYK-540: a save without the key says why, in Arabic (not the generic line)
  await page.getByTestId('sms-save').click(); await settle(page, 700);
  check(`${label}: a save without the key gives its real reason`, (await page.getByText('مفتاح الواجهة (API) مطلوب').count()) > 0, '');
  await page.getByRole('button', { name: 'تم', exact: true }).last().click().catch(() => {}); await settle(page, 300);
  await page.getByTestId('sms-key').fill(KEY);
  await page.getByTestId('sms-save').click(); await settle(page, 800);
  check(`${label}: the save carried the provider and the key`, Boolean(sent) && sent.includes('"provider":"taqnyat"') && sent.includes(KEY), String(sent).slice(0, 80));
  const status = await page.getByTestId('sms-status').innerText();
  check(`${label}: the status shows the sender and the last four characters`, status.includes('AnyService') && status.includes('wxyz'), status);
  const html = await page.content();
  const fields = await page.$$eval('input', els => els.map(e => e.value).join('|'));
  check(`${label}: the key is nowhere on the page after the save`, !html.includes(KEY) && !fields.includes(KEY), '');
  check(`${label}: the test button appears`, await page.getByTestId('sms-test').isVisible(), '');
  check(`${label}: nothing runs past the edge`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, '');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${viewport}-after.png`, fullPage: true });
  // AYK-526: the code length is a drop-down of exactly 4..8
  await page.getByRole('button', { name: 'المصادقة والحسابات' }).first().click();
  const choice = page.getByTestId('setting-choice-verify_otp_length');
  await choice.waitFor({ timeout: 15000 }).catch(() => {});
  const options = await choice.locator('option').allInnerTexts().catch(() => []);
  check(`${label}: the code length offers exactly 4,5,6,7,8`, options.join(',') === '4,5,6,7,8', options.join(','));
  // back to the server set-up
  await page.getByRole('button', { name: 'الرسائل النصية' }).first().click();
  page.once('dialog', d => d.accept());
  await page.getByTestId('sms-back').click();
  await page.getByRole('button', { name: /تأكيد|متابعة|نعم|حذف/ }).last().click({ timeout: 3000 }).catch(() => {});
  await settle(page, 800);
  check(`${label}: back to the server set-up`, /إعداد الخادم/.test(await page.getByTestId('sms-status').innerText()), '');
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
// AYK-529: every link tool on the integrations page shows red until a test passes, then green
const made = await api('/admin/integrations', { token: fixtures.adminToken, method: 'POST', body: { type: 'sms', provider: 'console', label: 'lamp test', mode: 'sandbox', is_enabled: true, credentials: {}, config: {} } });
const lampPage = await openAs({ adminToken: fixtures.adminToken, viewport: 'desktop' });
await goto(lampPage, '/admin/integrations'); await settle(lampPage, 1000);
const lamp = lampPage.getByTestId('link-lamp').first();
await lamp.waitFor({ timeout: 30000 }).catch(() => {});
check('UI link lamp: a never-tested tool is red «غير مربوط»', (await lamp.getAttribute('data-linked').catch(() => null)) === 'no' && /غير مربوط/.test(await lamp.innerText().catch(() => '')), String(made.status));
await lampPage.getByRole('button', { name: /اختبار|Test/ }).first().click(); await settle(lampPage, 1500);
const after = await lampPage.getByTestId('link-lamp').first().getAttribute('data-linked').catch(() => null);
const text = await lampPage.getByTestId('link-lamp').first().innerText().catch(() => '');
check('UI link lamp: after a test the lamp matches its result (green «مربوط» or red «غير مربوط»)', (after === 'yes' && /^\s*مربوط/.test(text)) || (after === 'no' && /غير مربوط/.test(text)), `${after} ${text}`);
await lampPage.context().close();
await close();
saveReport('ui-sms-account');
process.exit(summary('UI sms account').length ? 1 : 0);
