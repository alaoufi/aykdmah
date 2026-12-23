// AYK-554: the visitors counter's «today» is the day in Riyadh, so it restarts at midnight there (not at 03:00, when the database's own UTC day turns).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { riyadhDay, RIYADH_TODAY, riyadhTime } = require('../utils/riyadh');

test('AYK-554: the visitor day turns at midnight in Riyadh (21:00 UTC), not at midnight UTC', () => {
  assert.equal(riyadhDay(new Date('2026-12-08T20:59:59Z')), '2026-12-08');
  assert.equal(riyadhDay(new Date('2026-12-08T21:00:00Z')), '2026-12-09', 'midnight in Riyadh');
  assert.equal(riyadhDay(new Date('2026-12-08T23:30:00Z')), '2026-12-09', 'the window where UTC still says the old day');
  assert.equal(riyadhDay(new Date('2026-12-09T00:30:00Z')), '2026-12-09');
  assert.equal(riyadhDay(new Date('2026-12-09T20:59:00Z')), '2026-12-09');
});

test('AYK-554: the counter\'s SQL uses the Riyadh day, never the database server\'s CURRENT_DATE', () => {
  assert.match(RIYADH_TODAY, /AT TIME ZONE 'Asia\/Riyadh'/);
  const code = file => fs.readFileSync(path.join(__dirname, '..', 'services', file), 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(code('visitors.js'), /CURRENT_DATE/, 'visitors.js counts days in Riyadh');
  for (const line of code('maintenance.js').split('\n').filter(l => /visit_days|entity_views/.test(l))) assert.doesNotMatch(line, /CURRENT_DATE/, line.trim());
});

test('AYK-554: a stored (plain TIMESTAMP) time is converted to Riyadh through the helper, never read as if it were already Riyadh time', () => {
  assert.match(riyadhTime('started_at'), /current_setting\('TimeZone'\)/);
  assert.match(riyadhTime('started_at'), /AT TIME ZONE 'Asia\/Riyadh'/);
  const bare = /\b(?!CURRENT_TIMESTAMP\b)\w+\s+AT TIME ZONE 'Asia\/Riyadh'/;
  for (const file of ['traffic.js', 'maintenance.js', 'visitors.js']) {
    const lines = fs.readFileSync(path.join(__dirname, '..', 'services', file), 'utf8').split('\n').filter(line => !line.trim().startsWith('//'));
    for (const line of lines) assert.doesNotMatch(line, bare, `${file}: ${line.trim().slice(0, 120)}`);
  }
});
