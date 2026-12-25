import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { localizedName } from '../utils/localize';
import { findProfessions } from '../utils/professionSearch';
import useProfessionCatalog from '../hooks/useProfessionCatalog';
import HomeSearch from '../components/home/HomeSearch';
import ProfessionResults from '../components/home/ProfessionResults';

// AYK-576 (the owner: «ابي بحث بالرئيسية بالمهن و الكتابة»، and he chose «مقدمو الخدمة والطلبات»): the search results.
// With a profession: its providers and its open requests. With words only: the professions that answer them, to pick one
// (one alone opens at once). Nothing found: says so and keeps the box to try other words.
export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const q = (params.get('q') || '').slice(0, 80);
  const categoryId = /^\d+$/.test(params.get('category') || '') ? Number(params.get('category')) : null;
  const catalog = useProfessionCatalog(true);
  const category = catalog?.categories.find(row => Number(row.id) === categoryId) || null;
  const found = catalog && !categoryId ? findProfessions(q, catalog.categories, catalog.services) : [];
  const name = category ? localizedName(category, lang) : '';
  // AYK-580: words that answer one profession only open it at once (no «pick one» with a single choice).
  const only = !categoryId && found.length === 1 ? found[0].id : null;
  useEffect(() => { if (only) navigate(`/search?category=${only}&q=${encodeURIComponent(q)}`, { replace: true }); }, [only]);
  return (
    <div className="max-w-5xl mx-auto px-4 py-3 space-y-4" data-testid="search-page">
      <HomeSearch key={`${q}-${categoryId}`} initial={q || name} />
      {!catalog ? <p className="text-fg-muted">{t('common.loading')}</p>
        : categoryId ? (
          <>
            <h1 className="text-xl md:text-2xl font-extrabold text-fg m-0" data-testid="search-title">{category?.icon || '🛠️'} {t('search.results_for', { name })}</h1>
            <ProfessionResults categoryId={categoryId} name={name} />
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
