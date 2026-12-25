// AYK-316: the home page is a separate file loaded only after the main bundle has run, so on a
// first open the phone fetched its ~15 small files in a second wave (about 1 s on a weak network).
// This adds <link rel="modulepreload"> for the home page and everything it imports to index.html,
// so the browser fetches them together with the main bundle.
import { createHash } from 'node:crypto';

const HOME = /\/src\/pages\/HomePage\.jsx$/;

export function preloadHomePlugin() {
  return {
    name: 'ayk-preload-home',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle || {};
        const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
        const home = chunks.find(chunk => chunk.facadeModuleId && HOME.test(chunk.facadeModuleId.replace(/\\/g, '/')));
        if (!home) return html;
        const entry = chunks.find(chunk => chunk.isEntry);
        const already = new Set([entry?.fileName, ...(entry?.imports || [])]);
        const files = new Set();
        const walk = name => {
          if (!name || files.has(name) || already.has(name)) return;
          files.add(name);
          for (const next of bundle[name]?.imports || []) walk(next);
        };
        walk(home.fileName);
        // AYK-580: every page carried these links, so a visitor landing on any other page (a profession's page from a
        // search engine, sign-in, the guide) fetched the home's ~27 files (~92 KB) for nothing. A tiny script adds the
        // links only when the address is the home (the content policy allows no inline script, so it is its own file).
        const list = [...files].map(file => `/${file}`);
        const source = `(function(){if(location.pathname!=='/')return;${JSON.stringify(list)}.forEach(function(h){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=h;document.head.appendChild(l);});})();\n`;
        const fileName = `assets/home-preload-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
        bundle[fileName] = { type: 'asset', fileName, name: 'home-preload.js', names: ['home-preload.js'], originalFileName: null, originalFileNames: [], needsCodeReference: false, source };
        return [{ tag: 'script', attrs: { src: `/${fileName}`, async: true }, injectTo: 'head' }];
      },
    },
  };
}
