// AYK-583: the owner is told when the nightly backup did not really reach R2, and is not told when it did.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.NODE_ENV = 'test';
const watch = require('../services/backupWatch');

const NOW = Date.parse('2026-12-25T02:40:00Z');
const MB = 1024 * 1024;
const item = (modified, size) => ({ key: `daily/aykdmh-${modified}.tar.enc`, name: `aykdmh-${modified}.tar.enc`, modified, size });
const bucket = backups => ({ configured: true, bucket: 'x', backups });
const run = async (status, lastRun = null, previous = null) => {
  const sent = []; let saved = null;
  const result = await watch.check({ now: NOW, status, lastRun, previous, notify: async (ids, payload) => { sent.push(payload); }, save: async state => { saved = state; } });
  return { result, sent, saved };
};

test('today\'s upload is in the bucket: ok, and nobody is told', async () => {
  const { result, sent, saved } = await run(bucket([item('2026-12-25T00:41:10Z', 48 * MB), item('2026-12-24T00:40:55Z', 47 * MB)]));
  assert.equal(result.verdict, 'ok'); assert.equal(result.ok, true);
  assert.equal(sent.length, 0, 'no alert when the upload is there');
  assert.equal(saved.newest.modified, '2026-12-25T00:41:10Z'); assert.equal(saved.newest.size, 48 * MB);
});

test('nothing uploaded today: the owner is told, with the last good backup\'s date and the reason', async () => {
  const { result, sent } = await run(bucket([item('2026-12-24T00:40:55Z', 47 * MB), item('2026-12-23T00:40:00Z', 46 * MB)]),
    { state: 'failed', step: 'uploading', finished: '2026-12-25T00:43:00Z' });
  assert.equal(result.verdict, 'missing'); assert.equal(result.ok, false); assert.equal(result.told, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /لم تُرفع إلى R2/);
  assert.match(sent[0].body, /2026-12-24 00:40 UTC/); // the last successful upload, by its date
  assert.match(sent[0].body, /الرفع إلى R2 فشل/); // the reason, known from the script's own state
  assert.equal(sent[0].link, '/admin/reports/backups');
});

test('the script did not run at all today: said so', async () => {
  const { sent } = await run(bucket([item('2026-12-24T00:40:55Z', 47 * MB)]), { state: 'done', step: 'finished', finished: '2026-12-24T00:45:00Z' });
  assert.match(sent[0].body, /لم يعمل اليوم/);
});

test('the same failure is told once a day, not at every look', async () => {
  const first = await run(bucket([item('2026-12-24T00:40:55Z', 47 * MB)]));
  const again = await run(bucket([item('2026-12-24T00:40:55Z', 47 * MB)]), null, first.saved);
  assert.equal(first.sent.length, 1); assert.equal(again.sent.length, 0);
});

test('an upload far smaller than usual, an unreadable bucket and a missing key are each told', async () => {
  const small = await run(bucket([item('2026-12-25T00:41:10Z', 2 * MB), item('2026-12-24T00:40:55Z', 47 * MB)]));
  assert.equal(small.result.verdict, 'small'); assert.equal(small.sent.length, 1);
  const tiny = await run(bucket([item('2026-12-25T00:41:10Z', 1000)]));
  assert.equal(tiny.result.verdict, 'small');
  const denied = await run({ configured: true, bucket: 'x', error: 'access_denied', backups: [] });
  assert.equal(denied.result.verdict, 'unreadable'); assert.match(denied.sent[0].body, /رُفض/);
  const off = await run({ configured: false });
  assert.equal(off.result.verdict, 'off'); assert.equal(off.sent.length, 1);
  const offAgain = await run({ configured: false }, null, { ...off.saved, day: '2026-12-24', told_day: '2026-12-24', told_at: '2026-12-24T02:40:00Z' });
  assert.equal(offAgain.sent.length, 0, '«off» is told once a week, not daily');
});

test('a manual backup later the same day also counts as today\'s upload', () => {
  const verdict = watch.evaluate(bucket([item('2026-12-25T09:00:00Z', 48 * MB)]), Date.parse('2026-12-25T10:00:00Z'));
  assert.equal(verdict.verdict, 'ok');
});

test('the report shows each day with its upload, and a day with none as a gap', () => {
  const rows = watch.days(bucket([{ ...item('2026-12-25T00:41:10Z', 48 * MB), automatic: true }, { ...item('2026-12-23T00:40:00Z', 46 * MB), automatic: true },
    { ...item('2026-12-22T00:40:00Z', 45 * MB), automatic: true }]), NOW, 14);
  assert.deepEqual(rows.map(r => [r.day, r.uploaded]), [['2026-12-25', true], ['2026-12-24', false], ['2026-12-23', true], ['2026-12-22', true]]);
  assert.equal(rows[0].at, '2026-12-25T00:41:10Z'); assert.equal(rows[0].size, 48 * MB);
  // before the check time, today without an upload is «not due yet», not a gap
  const early = watch.days(bucket([{ ...item('2026-12-24T00:40:00Z', 46 * MB), automatic: true }]), Date.parse('2026-12-25T00:10:00Z'));
  assert.equal(early[0].pending, true);
});
