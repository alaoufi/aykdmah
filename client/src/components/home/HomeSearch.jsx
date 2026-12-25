import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconSearch } from '../common/Icons';
import { localizedName } from '../../utils/localize';
import { findProfessions } from '../../utils/professionSearch';
import useProfessionCatalog from '../../hooks/useProfessionCatalog';

// AYK-576 (the owner: «ابي بحث بالرئيسية بالمهن و الكتابة»): one box at the top of the home. Typing shows the
// professions that answer it (ة/ه، أ/ا، ي/ى… are the same) to pick from; picking one, or «ابحث», opens the results:
// the providers of that profession and its open requests (/search).
export default function HomeSearch({ className = '', initial = '' }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const navigate = useNavigate();
  const [query, setQuery] = useState(initial);
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const catalog = useProfessionCatalog(touched || Boolean(initial));
  const found = useMemo(() => (catalog ? findProfessions(query, catalog.categories, catalog.services) : []), [catalog, query]);
  const go = category => { setOpen(false); navigate(`/search?category=${category.id}&q=${encodeURIComponent(query.trim())}`); };
  const submit = event => {
    event.preventDefault();
    if (!query.trim()) return;
    if (found.length === 1) go(found[0]);
    else { setOpen(false); navigate(`/search?q=${encodeURIComponent(query.trim())}`); }
  };
  const shown = open && query.trim() && catalog;
  return (
    <form onSubmit={submit} role="search" className={`relative ${className}`} data-testid="home-search">
      <div className="flex items-center gap-1.5 bg-surface rounded-pill border border-border shadow-sm p-1 ps-3">
        <IconSearch size={17} className="text-fg-subtle shrink-0" />
        <input type="search" value={query} maxLength={80} autoComplete="off" enterKeyHint="search"
          placeholder={t('search.placeholder')} aria-label={t('search.placeholder')} aria-expanded={Boolean(shown)} aria-controls="home-search-list"
          className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[14.5px] py-1.5" data-testid="home-search-input"
          onFocus={() => { setTouched(true); setOpen(true); }} onChange={e => { setQuery(e.target.value); setTouched(true); setOpen(true); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }} />
        <button type="submit" className="btn btn-primary btn-sm rounded-pill shrink-0" data-testid="home-search-go">{t('common.search')}</button>
      </div>
      {shown && (
        <ul id="home-search-list" role="listbox" className="absolute z-30 inset-x-0 mt-1 list-none p-1 m-0 bg-surface border border-border rounded-card shadow-lift max-h-72 overflow-auto" data-testid="home-search-list">
          {found.length ? found.slice(0, 8).map(category => (
            <li key={category.id} role="option" aria-selected="false">
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => go(category)} data-testid="home-search-option"
                className="w-full text-start flex items-center gap-2 px-3 py-2.5 min-h-[44px] rounded-card bg-transparent border-0 hover:bg-surface-alt cursor-pointer text-[14px] font-semibold text-fg">
                <span aria-hidden="true">{category.icon || '🛠️'}</span>{localizedName(category, lang)}
              </button>
            </li>
          )) : <li className="px-3 py-2 text-[13px] text-fg-muted" data-testid="home-search-none">{t('search.no_profession')}</li>}
        </ul>
      )}
    </form>
  );
}
