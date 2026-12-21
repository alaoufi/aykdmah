// AYK-573: a save is confirmed only when the server's answer holds what was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sameSaved, unsavedKeys } from '../src/utils/verifySaved.js';

test('the same values in other shapes count as saved', () => {
  assert.ok(sameSaved('city_id', '12', 12));
  assert.ok(sameSaved('latitude', 24.7136, '24.713600'));
  assert.ok(sameSaved('address', '  حي  النخيل ', 'حي النخيل'));
  assert.ok(sameSaved('district_id', null, undefined));
  assert.ok(sameSaved('district_id', '', null));
  assert.ok(sameSaved('notify_while_away', 1, true));
  assert.ok(sameSaved('interest_category_ids', [3, 1], ['1', '3']));
});

test('a value the server did not keep is caught', () => {
  assert.deepEqual(unsavedKeys({ city_id: 5, latitude: 24.7, address: 'x' }, { city_id: 5, latitude: null, address: 'x' }), ['latitude']);
  assert.deepEqual(unsavedKeys({ city_id: 5 }, { city_id: 7 }), ['city_id']);
  assert.ok(!sameSaved('request_alerts_off', 1, 0));
});

test('fields the answer does not carry are not judged; no answer at all is not saved', () => {
  assert.deepEqual(unsavedKeys({ complete_profile: true, city_id: 2 }, { city_id: 2 }), []);
  assert.deepEqual(unsavedKeys({ city_id: 2 }, null), ['city_id']);
});
