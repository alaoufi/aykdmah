// AYK-546: how long each administration page takes to open, on a large data set: time until the network is quiet,
// the number of requests, the slowest request, and the script size. Read only (every request is a GET page load).
//   FILTERS_REQUESTS=6000 FILTERS_PROVIDERS=500 FILTERS_CLIENTS=300 AYK_TEST_PORT=5432 node e2e/filters/run-all.mjs perf
import fs from 'node:fs';
import path from 'node:path';
import { fixtures, OUT } from './lib.mjs';
import { openAs, goto, close } from './lib-ui.mjs';

const ROUTES = ['/admin', '/admin/users', '/admin/providers', '/admin/requests', '/admin/support', '/admin/notifications', '/admin/conversations',
  '/admin/reviews', '/admin/disputes', '/admin/verifications', '/admin/wallets', '/admin/plans', '/admin/ads', '/admin/categories', '/admin/services',
  '/admin/locations', '/admin/texts', '/admin/settings', '/admin/integrations', '/admin/marketers', '/admin/activity-logs', '/admin/security',
  '/admin/broadcasts', '/admin/calls', '/admin/marketing'];
const VIEW = process.env.PERF_VIEW || 'desktop';
const pct = (list, q) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))] || 0; };
const out = [];
for (const route of ROUTES) {
  const times = []; let sample = null;
  for (let run = 0; run < 3; run += 1) {
    const page = await openAs({ adminToken: fixtures.adminToken, viewport: VIEW });
    const calls = []; let scriptBytes = 0; const started = new Map();
    page.on('request', r => started.set(r, Date.now()));
    page.on('requestfinished', async r => {
      const ms = Date.now() - (started.get(r) || Date.now());
      const url = r.url();
      if (url.includes('/api/')) calls.push({ url: url.split('/api')[1].split('?')[0], ms });
      if (/\.js(\?|$)/.test(url)) { try { scriptBytes += (await r.response())?.headers()['content-length'] ? Number((await r.response()).headers()['content-length']) : 0; } catch (_) { /* gone */ } }
    });
    const t0 = Date.now();
    await goto(page, route).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
    times.push(Date.now() - t0);
    if (run === 2) sample = { calls, scriptBytes };
    await page.context().close();
  }
  const slowest = (sample.calls.sort((a, b) => b.ms - a.ms)[0]) || { url: '-', ms: 0 };
  out.push({ route, p50: pct(times, 0.5), max: Math.max(...times), requests: sample.calls.length, slowest: `${slowest.url} ${slowest.ms}ms`, scriptKB: Math.round(sample.scriptBytes / 1024) });
  console.log(`${route.padEnd(26)} idle p50 ${String(pct(times, 0.5)).padStart(5)} ms  max ${String(Math.max(...times)).padStart(5)}  api calls ${String(sample.calls.length).padStart(2)}  slowest ${slowest.url} ${slowest.ms} ms`);
}
fs.writeFileSync(path.join(OUT, `perf-admin-${VIEW}.json`), JSON.stringify(out, null, 2));
await close();
