// AYK-532: «إثبات ملكية النطاق»: three pasted forms give one tag, a bad paste is refused, saving puts the tag in the HTML the server
// sends (no browser, as the platform's crawler asks), and an empty save removes it. Computer and phone sizes.
import { fixtures, check, summary, saveReport, BASE } from './lib.mjs';
import { wanted, openAs, goto, settle, close } from './lib-ui.mjs';

const TOKEN = 'sbc0123456789abcdef0123456789abcdef';
const crawl = async () => (await fetch(`${BASE}/api/seo/page/`)).text();
for (const viewport of wanted) {
  const page = await openAs({ adminToken: fixtures.adminToken, viewport });
  const label = `UI domain ${viewport}`;
  await goto(page, '/admin/domain-verification'); await settle(page, 800);
  const input = page.getByTestId('domain-input');
  await input.waitFor({ timeout: 30000 });
  const tag = `<meta name="domain-verification" content="${TOKEN}">`;
  for (const [name, text] of [['the whole tag', tag], ['the DNS-record form', `domain-verification=${TOKEN}`], ['the bare token', TOKEN]]) {
    await input.fill(text);
    check(`${label}: ${name} gives the same preview`, (await page.getByTestId('domain-preview').innerText()).includes(tag), await page.getByTestId('domain-preview').innerText());
  }
  await input.fill(`${TOKEN}"><script>alert(1)</script>`);
  check(`${label}: an injection attempt is refused with the owner's message and cannot be saved`, /الرمز غير صالح/.test(await page.getByTestId('domain-preview').innerText()) && await page.getByTestId('domain-save').isDisabled(), '');
  await input.fill(tag);
  await page.getByTestId('domain-save').click(); await settle(page, 900);
  check(`${label}: saved, the status shows the end of the token`, (await page.getByTestId('domain-status').innerText()).includes(TOKEN.slice(-4)), await page.getByTestId('domain-status').innerText());
  const html = await crawl();
  check(`${label}: the HTML the server sends carries the tag in the head, once`, (html.match(new RegExp(`name="domain-verification" content="${TOKEN}"`, 'g')) || []).length === 1 && html.indexOf(TOKEN) < html.indexOf('</head>'), html.slice(0, 80));
  check(`${label}: nothing runs past the edge`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, '');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/domain-${viewport}-after.png`, fullPage: true });
  await input.fill(''); await page.getByTestId('domain-save').click(); await settle(page, 900);
  check(`${label}: an empty save removes the tag`, !(await crawl()).includes(TOKEN), '');
  check(`${label}: no page errors`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  await page.context().close();
}
await close();
saveReport('ui-domain');
process.exit(summary('UI domain').length ? 1 : 0);
