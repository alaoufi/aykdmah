import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// preferences.js imports its base themes without a file extension (as Vite does), which plain Node cannot resolve: the file is
// read, its two theme imports stubbed, and the rest run as it is.
const source = fs.readFileSync(new URL('../src/theme/preferences.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export (const|function) /gm, '$1 ')
  .replace(/\bdefaultTheme\b|\bdark\b(?=[,\s)])/g, m => m);
const context = vm.createContext({ localStorage: { getItem: () => null, setItem() {} }, window: { matchMedia: () => ({ matches: false }) }, defaultTheme: {}, dark: {}, console });
vm.runInContext(`${source}\nthis.normalizePrefs = normalizePrefs; this.DEFAULT_PREFS = DEFAULT_PREFS; this.TEMPLATES = TEMPLATES;`, context);
const { normalizePrefs, DEFAULT_PREFS, TEMPLATES } = context;

// AYK-517: the site's current look is the template «classic», the default, and a visitor's choice is kept only if it exists.
test('the current look is the default template, and nothing else about the default changed', () => {
  assert.equal(DEFAULT_PREFS.template, 'classic');
  assert.ok(TEMPLATES.classic);
  assert.equal(JSON.stringify(DEFAULT_PREFS), JSON.stringify({ mode: 'light', palette: 'brand', contrast: false, scale: 'm', template: 'classic' }));
});

test('an unknown or missing template falls back to the current look; a known one is kept', () => {
  assert.equal(normalizePrefs({}).template, 'classic');
  assert.equal(normalizePrefs({ template: 'nope' }).template, 'classic');
  assert.equal(normalizePrefs({ template: '__proto__' }).template, 'classic');
  assert.equal(normalizePrefs({ template: 'classic', palette: 'saudi' }).template, 'classic');
  assert.equal(normalizePrefs({ template: 'grid' }).template, 'grid', 'the grid template the owner chose is a valid choice');
  assert.equal(normalizePrefs({}).template, 'classic', 'but it is never the default');
  assert.equal(normalizePrefs({ template: 'classic', palette: 'saudi' }).palette, 'saudi');
});

test('preferences saved before templates existed still read, and get the current look', () => {
  const old = normalizePrefs({ mode: 'dark', palette: 'desert', contrast: true, scale: 'l' });
  assert.equal(JSON.stringify(old), JSON.stringify({ mode: 'dark', palette: 'desert', contrast: true, scale: 'l', template: 'classic' }));
});
