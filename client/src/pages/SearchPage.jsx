import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listMatchingProviders } from '../services/serviceService';
import { listNearbyRequests } from '../services/requestService';
import { localizedName } from '../utils/localize';
import { findProfessions } from '../utils/professionSearch';
import { useAuth } from '../hooks/useAuth';
import useProfessionCatalog from '../hooks/useProfessionCatalog';
import HomeSearch from '../components/home/HomeSearch';
import ProviderTile from '../components/home/ProviderTile';
import RequestCard from '../components/home/RequestCard';

// AYK-576 (the owner: «ابي بحث بالرئيسية بالمهن و الكتابة»، and he chose «مقدمو الخدمة والطلبات»): the search results.
// With a profession: its providers and its open requests. With words only: the professions that answer them, to pick one
// (one alone opens at once). Nothing found: says so and keeps the box to try other words.
export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const q = (params.get('q') || '').slice(0, 80);
  const categoryId = /^\d+$/.test(params.get('category') || '') ? Number(params.get('category')) : null;
  const catalog = useProfessionCatalog(true);
  const category = catalog?.categories.find(row => Number(row.id) === categoryId) || null;
  const found = catalog && !categoryId ? findProfessions(q, catalog.categories, catalog.services) : [];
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

  const name = category ? localizedName(category, lang) : '';
  const chat = row => (user ? navigate(`/providers/${row.id}`) : navigate('/login', { state: { from: `/providers/${row.id}` } }));
  const skeleton = height => Array.from({ length: 3 }).map((_, i) => <div key={i} className={`${height} rounded-card bg-surface-alt animate-pulse`} />);

  return (
    <div className="max-w-5xl mx-auto px-4 py-3 space-y-4" data-testid="search-page">
      <HomeSearch key={`${q}-${categoryId}`} initial={q || name} />
      {!catalog ? <p className="text-fg-muted">{t('common.loading')}</p>
        : categoryId ? (
          <>
            <h1 className="text-xl md:text-2xl font-extrabold text-fg m-0" data-testid="search-title">{category?.icon || '🛠️'} {t('search.results_for', { name })}</h1>
            <section data-testid="search-providers">
              <h2 className="text-[16px] font-extrabold text-fg mb-1.5">👷 {t('search.providers_title', { name })}</h2>
              <div className="ayk-provider-grid grid grid-cols-1 sm:grid-cols-2 gap-1.5" aria-busy={providers === null}>
                {providers === null ? skeleton('h-14')
                  : !providers.length ? <p className="text-[13.5px] text-fg-muted m-0 col-span-full" data-testid="search-no-providers">{t('search.no_providers', { name })}</p>
                    : providers.slice(0, more ? 100 : 10).map(row => <ProviderTile key={row.id} row={row} onChat={() => chat(row)} testId="search-provider" />)}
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
          </>
        ) : found.length ? (
          <section data-testid="search-professions">
            <h1 className="text-lg font-extrabold text-fg mb-2">{t('search.pick_profession', { q })}</h1>
            <div className="flex flex-wrap gap-2">
              {found.map(row => (
                <Link key={row.id} to={`/search?category=${row.id}&q=${encodeURIComponent(q)}`} data-testid="search-profession"
                  className="px-3 py-2 rounded-pill border border-border bg-surface font-semibold text-[14px] no-underline text-fg hover:border-primary">
                  {row.icon || '🛠️'} {localizedName(row, lang)}
                </Link>
              ))}
            </div>
          </section>
        ) : (
          <p className="card text-[14px] text-fg-muted" role="status" data-testid="search-nothing">{q ? t('search.nothing', { q }) : t('search.placeholder')}</p>
        )}
    </div>
  );
}
