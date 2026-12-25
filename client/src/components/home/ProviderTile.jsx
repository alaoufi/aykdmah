import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { localizedJoinedName } from '../../utils/localizeJoined';
import RatingInline from '../reviews/RatingInline';
import ContactButtons from '../providers/ContactButtons';
import { providerName } from '../../utils/providerName';

// One provider in a short list: photo, name, profession and district, rating, and the ways to reach him
// (AYK-435). Shared by the visitors' home and the search results (AYK-576).
export default function ProviderTile({ row, onChat, testId = 'guest-provider', profession = '' }) {
  const { i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  return (
    <div className="ayk-provider-tile tone-provider rounded-card px-2.5 py-2 flex items-center gap-2.5" data-testid={testId}>
      <Link to={`/providers/${row.id}`} className="ayk-tile-link min-w-0 flex-1 flex items-center gap-2.5 no-underline">
        {row.avatar
          ? <img src={row.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" loading="lazy" />
          : <span className="w-10 h-10 rounded-full grid place-items-center bg-brand-50 text-[18px] shrink-0" aria-hidden="true">🛠️</span>}
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-extrabold text-fg truncate">{providerName(row)}</span>
          <span className="block text-[11.5px] text-fg-muted truncate">
            {/* AYK-580: in a search for one profession the tile names that profession (the provider's first one may be another). */}
            {[profession || localizedJoinedName(row, 'category', lang), localizedJoinedName(row, 'district', lang)].filter(Boolean).join(' · ')}
          </span>
          {Number(row.rating_count) > 0 && <RatingInline className="text-[11px]" size={11} average={row.rating_avg} count={row.rating_count} showCount={false} />}
        </span>
      </Link>
      <ContactButtons size="xs" testId="guest-contact" phone={row.public_phone} whatsapp={row.public_whatsapp}
        onChat={onChat} link={`/providers/${row.id}`} />
    </div>
  );
}
