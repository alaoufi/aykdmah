// AYK-548: the visitor sources: the source of a visit, the device, an address as a number, the three classes of a visit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sourceOf, deviceOf, qualityOf, inAppOf } = require('../services/traffic');
const geo = require('../services/geoRanges');

const TIKTOK_APP = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 musical_ly_2023 BytedanceWebview/d8a21c6';
test('the source: the campaign name, then the ad click id, then the referrer, then the app browser, else direct', () => {
  assert.deepEqual(sourceOf({ utm_source: 'TikTok', utm_medium: 'cpc', utm_campaign: 'launch' }, ''), { source: 'tiktok', is_paid: 1, campaign: 'launch', referrer_host: null, in_app: null });
  assert.equal(sourceOf({ click: 'ttclid' }, '').source, 'tiktok');
  assert.equal(sourceOf({ click: 'ttclid' }, '').is_paid, 1);
  assert.equal(sourceOf({ click: 'fbclid' }, '').is_paid, 0, 'a shared link also carries fbclid: not called paid');
  assert.equal(sourceOf({ ref: 'https://www.google.com/search?q=x' }, '').source, 'google');
  assert.equal(sourceOf({ ref: 'https://l.instagram.com/?u=x' }, '').source, 'instagram');
  assert.equal(sourceOf({ ref: 'https://blog.example.org/post' }, '').source, 'site:blog.example.org');
  assert.equal(sourceOf({ ref: 'https://aykdmh.sa/services', own: 'aykdmh.sa' }, '').source, 'direct', 'our own pages are not a source');
  assert.equal(sourceOf({}, TIKTOK_APP).source, 'tiktok', 'the app browser tells where it was opened from when the referrer is gone');
  assert.equal(sourceOf({}, TIKTOK_APP).in_app, 'tiktok');
  assert.equal(sourceOf({ utm_source: 'newsletter' }, '').source, 'newsletter');
  assert.equal(sourceOf({}, 'Mozilla/5.0').source, 'direct');
  assert.equal(inAppOf('Mozilla/5.0 (iPhone) Instagram 300.0'), 'instagram');
});
test('device and system from the browser text', () => {
  assert.deepEqual(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148'), { device: 'mobile', os: 'iOS' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Linux; Android 13; Pixel 7) Mobile Safari'), { device: 'mobile', os: 'Android' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Linux; Android 13; SM-X700) Safari/537.36'), { device: 'tablet', os: 'Android' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), { device: 'tablet', os: 'iOS' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120'), { device: 'desktop', os: 'Windows' });
});
test('the three classes of a visit', () => {
  const base = { crawler: 0, webdriver: 0, network: null, taps: 0, seconds: 0, pages: 1 };
  assert.equal(qualityOf(base), 'quick');
  assert.equal(qualityOf({ ...base, taps: 1 }), 'real');
  assert.equal(qualityOf({ ...base, seconds: 10 }), 'real');
  assert.equal(qualityOf({ ...base, seconds: 9 }), 'quick');
  assert.equal(qualityOf({ ...base, pages: 2 }), 'real');
  assert.equal(qualityOf({ ...base, taps: 5, network: 'datacenter' }), 'suspect', 'a data-centre network is suspicious whatever it did');
  assert.equal(qualityOf({ ...base, taps: 5, webdriver: 1 }), 'suspect');
  assert.equal(qualityOf({ ...base, taps: 5, crawler: 1 }), 'suspect');
  assert.equal(qualityOf({ ...base, taps: 5 }, true), 'suspect', 'more than 30 visits a day from one visitor');
  assert.equal(qualityOf({ ...base, network: 'operator', seconds: 20 }), 'real');
});
test('an address as a number (IPv4 and IPv6) and the names of the places', async () => {
  assert.equal(geo.ipToNumber('1.2.3.4'), 16909060n);
  assert.equal(geo.ipToNumber('::ffff:1.2.3.4'), 16909060n);
  assert.equal(geo.ipToNumber('::1'), 1n);
  assert.equal(geo.ipToNumber('2a01:4f8::1'), 55832868898047719633825846016008519681n);
  assert.equal(geo.ipToNumber('not an address'), null);
  assert.equal(geo.regionName('Riyadh Region'), 'منطقة الرياض');
  assert.equal(geo.regionName('Mecca Region'), 'منطقة مكة المكرمة');
  assert.equal(geo.cityName('Riyadh (Al Olaya)'), 'الرياض');
  assert.equal(geo.cityName('Jeddah'), 'جدة');
  assert.equal(geo.cityName('Some Small Town'), 'Some Small Town');
  assert.equal(geo.kindOf('Saudi Telecom Company JSC'), 'operator');
  assert.equal(geo.kindOf('Amazon.com, Inc.'), 'datacenter');
  assert.equal(geo.kindOf('Telmex Colombia S.A.'), null, 'a word inside a name is not a data centre');
  assert.equal(geo.kindOf('Akamai International B.V.'), null, 'iCloud Private Relay leaves through it: real people');
});
test('the database lines are read: Saudi cities only, and the networks that matter', async () => {
  const { Readable } = require('node:stream');
  const cities = await geo.readCities(Readable.from([
    '1.0.0.0,1.0.0.255,OC,AU,Queensland,"South Brisbane",-27.4,153.0\n',
    '5.1.0.0,5.1.0.255,AS,SA,"Riyadh Region",Riyadh,24.7,46.7\n',
    '5.2.0.0,5.2.0.255,AS,SA,"Mecca Region","Jeddah",21.5,39.2\n',
    '2a02:1::,2a02:1::ffff,AS,SA,"Eastern Province","Dammam",26.4,50.1\n',
  ]));
  assert.equal(cities.length, 3);
  assert.deepEqual(cities[0].slice(2), ['منطقة الرياض', 'الرياض']);
  assert.deepEqual(cities[1].slice(2), ['منطقة مكة المكرمة', 'جدة']);
  const networks = await geo.readAsns(Readable.from([
    '1.0.0.0,1.0.0.255,16509,"Amazon.com, Inc."\n', '2.0.0.0,2.0.0.255,39386,"Saudi Telecom Company JSC"\n', '3.0.0.0,3.0.0.255,1,"Some Home ISP"\n',
  ]));
  assert.deepEqual(networks.map(r => r[4]), ['datacenter', 'operator']);
});
