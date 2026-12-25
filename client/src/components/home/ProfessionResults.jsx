import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listMatchingProviders } from '../../services/serviceService';
import { listNearbyRequests } from '../../services/requestService';
import { useAuth } from '../../hooks/useAuth';
import ProviderTile from './ProviderTile';
import RequestCard from './RequestCard';

// AYK-576/580: one profession's providers and its open requests, for everyone. Used by the search results and by a
// profession's own page (which showed a visitor a title and nothing else).
export default function ProfessionResults({ categoryId, name }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [providers, setProviders] = useState(null);
  const [requests, setRequests] = useState(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!categoryId) return undefined;
    let alive = true;
    setProviders(null); setRequests(null); setMore(false);
    listMatchingProviders({ scope: 'all', categoryIds: String(categoryId) })
      .then(res => { if (alive) setProviders(res?.providers || []); }).catch(() => { if (alive) setProviders([]); });
    listNearbyRequests({ limit: 20, status: 'open', category_ids: String(categoryId) })
      .then(res => { if (alive) setRequests(res.data || []); }).catch(() => { if (alive) setRequests([]); });
    return () => { alive = false; };
  }, [categoryId]);
  const chat = row => (user ? navigate(`/providers/${row.id}`) : navigate('/login', { state: { from: `/providers/${row.id}` } }));
  const skeleton = height => Array.from({ length: 3 }).map((_, i) => <div key={i} className={`${height} rounded-card bg-surface-alt animate-pulse`} />);
  return (
    <div className="space-y-4">
      <section data-testid="search-providers">
        <h2 className="text-[16px] font-extrabold text-fg mb-1.5">👷 {t('search.providers_title', { name })}</h2>
        <div className="ayk-provider-grid grid grid-cols-1 sm:grid-cols-2 gap-1.5" aria-busy={providers === null}>
          {providers === null ? skeleton('h-14')
            : !providers.length ? <p className="text-[13.5px] text-fg-muted m-0 col-span-full" data-testid="search-no-providers">{t('search.no_providers', { name })}</p>
              : providers.slice(0, more ? 100 : 10).map(row => <ProviderTile key={row.id} row={row} onChat={() => chat(row)} testId="search-provider" profession={name} />)}
        </div>
        {providers && providers.length > 10 && !more && (
          <button type="button" onClick={() => setMore(true)} className="mt-2 w-full btn btn-outline btn-sm">{t('home.guest_more')} ({providers.length - 10})</button>
        )}
      </section>
      <section data-testid="search-requests">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <h2 className="text-[16px] font-extrabold text-fg m-0">📨 {t('search.requests_title', { name })}</h2>
          <Link to={`/opportunities?all=1&category_ids=${categoryId}`} className="text-primary font-semibold text-[13px]">{t('home.view_all')}</Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5" aria-busy={requests === null}>
          {requests === null ? skeleton('h-20')
            : !requests.length ? <p className="text-[13.5px] text-fg-muted m-0 col-span-full" data-testid="search-no-requests">{t('search.no_requests', { name })}</p>
              : requests.map(item => <RequestCard key={item.id} item={item} />)}
        </div>
      </section>
    </div>
  );
}
