import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { headingTitle } from '../utils/pageTitle.js';

// AYK-572 (the owner: «تتأكد من الصفحة ومحتواها وعنوانها ومدى مطابقته»): the browser tab names the page that
// is open. It reads the page's own heading (already in the reader's language), so it always says what the
// page says. The first page served for search engines keeps the server's title (meta «ayk-seo», AYK-569);
// once the visitor moves inside the app, that title no longer fits and gives way.
export default function usePageTitle(root = 'main') {
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  const first = useRef(true);
  useEffect(() => {
    const keepServed = first.current && document.head.querySelector('meta[name="ayk-seo"]');
    if (!first.current) document.head.querySelector('meta[name="ayk-seo"]')?.remove();
    first.current = false;
    if (keepServed) return undefined;
    const brand = t('common.brand');
    const apply = () => {
      // The home page is the site itself: its tab keeps the name and the tagline.
      const node = pathname === '/' ? null : document.querySelector(`${root} h1, ${root} h2`);
      document.title = headingTitle(node?.textContent, brand) || `${brand} — ${t('common.tagline')}`;
    };
    // The page draws its heading after its data arrives: look again a little later.
    const timers = [0, 600, 2000].map(ms => setTimeout(apply, ms));
    return () => timers.forEach(clearTimeout);
  }, [pathname, i18n.resolvedLanguage]);
}
