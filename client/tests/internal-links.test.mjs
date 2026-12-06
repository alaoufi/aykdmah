// AYK-550: no broken link inside the app: every path the code sends a person to (a link, a button, a redirect) is a page that exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = new URL('../src/', import.meta.url).pathname;
const routes = fs.readFileSync(path.join(src, 'routes.jsx'), 'utf8');
const nav = fs.readFileSync(path.join(src, 'layouts/adminNav.js'), 'utf8') + fs.readFileSync(path.join(src, 'layouts/AdminLayout.jsx'), 'utf8');

const patterns = [...routes.matchAll(/path="(\/[^"]*)"/g)].map(m => m[1]).filter(p => p !== '*');
const toRegex = p => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+').replace(/\/\*$/, '(/.*)?')}/?$`);
const known = patterns.map(toRegex);
// pages the server (not the router) serves, and the files of the site
const SERVER_PAGES = [/^\/api\//, /^\/assets\//, /^\/icons\//, /^\/brand\//, /^\/screens\//, /^\/downloads?\//, /^\/livekit/, /^\/\.well-known\//, /^\/(robots\.txt|sitemap\.xml|manifest\.webmanifest|version\.json|sw\.js|favicon\.ico|offline\.html)$/, /^\/s\//];
const exists = p => known.some(re => re.test(p)) || SERVER_PAGES.some(re => re.test(p));

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : /\.(jsx?|mjs)$/.test(entry.name) ? [full] : [];
  });
}

test('every internal link and navigation in the code leads to a page that exists', () => {
  const found = [];
  for (const file of walk(src)) {
    const text = fs.readFileSync(file, 'utf8');
    // to="/x", to={'/x'}, href="/x", navigate('/x'), Navigate to="/x", link: '/x', window.location = '/x'
    const re = /(?:\bto=\{?\s*|\bhref=\{?\s*|navigate\(\s*|\bto:\s*|window\.location(?:\.href)?\s*=\s*)[`'"](\/[A-Za-z0-9_\-./:]*)[`'"?#]/g;
    for (const m of text.matchAll(re)) {
      const target = m[1].replace(/\/$/, '') || '/';
      if (/\$\{/.test(target)) continue;
      found.push({ file: path.relative(src, file), target });
    }
    // template links: `/requests/${id}` -> the parameter becomes a segment; `/services${query}` -> the page before the query
    for (const m of text.matchAll(/(?:\bto=\{?\s*|\bhref=\{?\s*|navigate\(\s*)`(\/[^`]*)/g)) {
      const raw = m[1].split(/[?#]/)[0];
      const cut = raw.indexOf('${');
      let target = cut === -1 ? raw : raw.slice(0, cut);
      if (cut !== -1 && target.endsWith('/')) target += 'x';
      if (cut !== -1 && raw.slice(cut).match(/^\$\{[^}]*\}\/[A-Za-z]/)) continue; // a parameter followed by more path: not judged here
      target = target.replace(/\/$/, '') || '/';
      found.push({ file: path.relative(src, file), target });
    }
  }
  assert.ok(found.length > 50, `the scan found ${found.length} links: it should find many`);
  const broken = found.filter(({ target }) => !exists(target));
  assert.deepEqual(broken.map(b => `${b.file} -> ${b.target}`), [], `broken links:\n${broken.map(b => `${b.file} -> ${b.target}`).join('\n')}`);
});

test('every item of the administration menu opens a page that exists', () => {
  const items = [...nav.matchAll(/to:\s*'(\/admin[^']*)'/g)].map(m => m[1]);
  assert.ok(items.length > 20);
  const broken = items.filter(item => !exists(item));
  assert.deepEqual(broken, []);
});
