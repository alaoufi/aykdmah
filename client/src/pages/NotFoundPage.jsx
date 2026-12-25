import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export default function NotFoundPage() {
  const { t } = useTranslation();
  // AYK-580: an address that is not a page answers 200 (the app's shell), so search engines kept it as a page.
  // While this page shows, the document says «noindex»; it is taken off again on leaving.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex';
    meta.setAttribute('data-not-found', '1');
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  return (
    <div className="container page text-center" data-testid="not-found">
      <div style={{ fontSize: 80 }}>🔍</div>
      <h1>{t('errors.not_found')}</h1>
      <Link to="/" className="btn btn-primary">{t('nav.home')}</Link>
    </div>
  );
}
