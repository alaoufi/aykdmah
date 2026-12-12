import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MapContainer, Marker, Circle } from 'react-leaflet';
import { icon } from 'leaflet';
import markerImage from 'leaflet/dist/images/marker-icon.png';
import markerImage2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import 'leaflet/dist/leaflet.css';
import api, { apiError } from '../services/api';
import BaseTileLayer from '../components/map/BaseTileLayer';
import Avatar from '../components/common/Avatar';
import AvailabilityBadge, { PresenceTag, WeekSchedule } from '../components/common/AvailabilityBadge';
import { DirectoryButton, providerLink } from '../components/providers/ShareProviderLink';
import ShareMenu from '../components/common/ShareMenu';
import StarRating from '../components/reviews/StarRating';
import ReviewCard from '../components/reviews/ReviewCard';
import TrustSummary from '../components/reviews/TrustSummary';
import { getUserReviews } from '../services/reviewService';
import ContactButtons from '../components/providers/ContactButtons';
import { contactDirect } from '../services/requestService';
import { useAuth } from '../hooks/useAuth';
import { LoadingState, ErrorState } from '../components/common/Spinner';
import { directionsUrl } from '../utils/directions';
import { localizedName } from '../utils/localize';
import ExpandableText from '../components/common/ExpandableText';
import useContactIntro from '../hooks/useContactIntro';
import { providerName } from '../utils/providerName';

const pinIcon = icon({ iconUrl: markerImage, iconRetinaUrl: markerImage2x, shadowUrl: markerShadow,
  iconSize: [25, 41], iconAnchor: [12, 41], shadowSize: [41, 41] });

export default function ProviderProfilePage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const intro = useContactIntro();
  const lang = i18n.resolvedLanguage;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [note, setNote] = useState('');
  const { user: me } = useAuth();
  const navigate = useNavigate();
  const [chatting, setChatting] = useState(false);
  const self = me && Number(me.id) === Number(id);
  // «محادثة» (AYK-379): the chat with this provider (the existing one, or a new direct request).
  const startChat = async () => {
    if (!me) { navigate('/login', { state: { from: `/providers/${id}` } }); return; }
    setChatting(true); setNote('');
    try { const res = await contactDirect(Number(id)); if (res?.conversation_id) navigate(`/chat/${res.conversation_id}`); }
    catch (err) { if (!err?.cancelled) setNote(apiError(err)); }
    finally { setChatting(false); }
  };
  const [reviews, setReviews] = useState(null);
  const mapRef = useRef(null);

  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    api.get(`/users/${encodeURIComponent(id)}`)
      .then(({ data: body }) => {
        if (!current) return;
        if (body.data?.user?.role !== 'provider') setError('map.provider_not_found');
        else setData(body.data);
      })
      .catch(() => { if (current) setError('map.provider_not_found'); });
    // The latest opinions, shown to everyone on the page (AYK-320).
    setReviews(null);
    getUserReviews(id, { type: 'on_provider', limit: 5 })
      .then(body => { if (current) setReviews(Array.isArray(body?.data) ? body.data : []); })
      .catch(() => { if (current) setReviews([]); });
    return () => { current = false; };
  }, [id]);

  if (error) return <div className="container py-6"><ErrorState message={t(error)} /></div>;
  if (!data) return <LoadingState />;

  const { user, provider = {} } = data;
  const exact = provider.fixed_latitude != null && provider.fixed_longitude != null;
  const point = exact ? [Number(provider.fixed_latitude), Number(provider.fixed_longitude)] : null;
  const city = localizedName({ name_ar: user.city_name_ar, name_en: user.city_name_en, name: user.city_name }, lang);
  const radius = Number(provider.service_radius_km) || null;

  const count = Number(provider.rating_count) || 0;
  const average = Number(provider.rating_avg) || 0;
  const done = Number(provider.completed_orders) || 0;
  const name = providerName({ business_name: provider.business_name, full_name: user.full_name });

  return (
    <div className="container py-4 space-y-3 max-w-3xl pb-28 md:pb-6">
      {/* AYK-320 (the owner): the provider's details in one panel, the rating clear to everyone, and
          contact and sharing as drop-down menus. */}
      <section className="card tone-provider p-4 space-y-4" data-testid="provider-panel">
        <div className="flex gap-3 items-center">
          <Avatar src={user.avatar} name={user.full_name} size="lg" />
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-fg truncate" data-testid="provider-name">{name}</h1>
            {/* AYK-555 (the owner: «فصل الاسم عن المهنة»): the profession on its own line, never inside the name. */}
            {Array.isArray(provider.professions) && provider.professions.length > 0 && (
              <div className="text-[13px] text-fg-muted font-semibold" data-testid="provider-professions" title={t('provider.profession_line_label')} aria-label={t('provider.profession_line_label')}>
                🛠️ {provider.professions.map(p => localizedName(p, i18n.resolvedLanguage || 'ar')).join('، ')}
              </div>
            )}
            <div className="text-[12.5px] text-fg-muted">
              {user.is_verified ? `✓ ${t('map.verified')}` : ''}
              {user.is_verified && city ? ' · ' : ''}
              {city || ''}
            </div>
            {provider.availability && <div className="mt-1 space-y-0.5">
              <span className="flex items-center gap-2 flex-wrap">
                <AvailabilityBadge availability={provider.availability} name={name} />
                <PresenceTag present={provider.availability.present} lastSeen={provider.availability.last_seen_at} />
              </span>
              {/* AYK-366: the whole week on the provider's page. */}
              <details className="text-[12.5px]"><summary className="cursor-pointer font-semibold text-primary">🗓️ {t('availability.schedule_title')}</summary>
                <div className="mt-1"><WeekSchedule availability={provider.availability} /></div></details>
            </div>}
          </div>
        </div>

        {/* AYK-433: the rating panel only when there are ratings; completed jobs alone otherwise. */}
        {count > 0 ? (
        <div className="rounded-card bg-surface border border-border p-3 flex items-center gap-3 flex-wrap" data-testid="provider-rating">
          <span className="text-3xl font-extrabold text-fg leading-none">{average.toFixed(1)}</span>
          <div className="min-w-0">
            <StarRating value={average} readOnly size={20} />
            <div className="text-[12.5px] text-fg-muted">
              {t('provider_page.rating_count', { count })}
              {done ? ` · ${t('provider_page.completed', { count: done })}` : ''}
            </div>
          </div>
        </div>
        ) : done ? <p className="m-0 text-[12.5px] text-fg-muted">{t('provider_page.completed', { count: done })}</p> : null}

        {/* AYK-379: three ways, the numbers only when the provider shows them. AYK-427: as clear
            buttons, one tap each, instead of a menu. */}
        {!self && <ContactButtons title={`💬 ${t('provider_page.contact')}`} phone={provider.public_phone} whatsapp={provider.public_whatsapp}
          busy={chatting} onChat={startChat} testId="provider-contact" intro={intro()} link={`/providers/${user.id}`} />}
        <div className="flex flex-wrap gap-2 items-start">
          <DirectoryButton providerId={user.id} name={name} onNote={setNote} />
          {/* AYK-382: share this provider: WhatsApp, Telegram, Facebook, X, TikTok, link, QR. */}
          <ShareMenu url={providerLink(user.id)} title={name} text={t('share_provider.message', { name })} testId="provider-share-menu" />
        </div>
        {note && <p role="status" className="text-[12.5px] text-fg-muted m-0">{note}</p>}
      </section>

      {/* AYK-433: the opinions section only when there are opinions. */}
      {(reviews?.length > 0 || count > 0) && <section className="card p-4 space-y-2" data-testid="provider-reviews">
        <h2 className="font-bold text-fg">⭐ {t('chat.provider_opinions')}</h2>
        {reviews === null ? <p className="text-[13px] text-fg-muted">{t('common.loading')}</p>
          : !reviews.length ? null
          : <div className="space-y-2">{reviews.map(review => <ReviewCard key={review.id} review={review} />)}</div>}
        {count > reviews?.length && <TrustSummary userId={user.id} average={average} count={count} />}
      </section>}

      {/* AYK-377: «وصف الخدمات», a few lines that open in place, in the reader's language. */}
      {provider.bio && <ExpandableText text={provider.bio} translated={provider.bio_translated} lines={4} title={t('provider.services_description')} testId="provider-bio" />}

      <div className="card p-4 space-y-2">
        <h2 className="font-bold text-fg">{t('map.service_area')}</h2>
        <p className="text-[13px] text-fg-muted">
          {radius ? t('map.serves_within', { value: radius, city: city || t('map.their_city') }) : t('map.area_unknown')}
          {provider.location_mode === 'mobile' && ` · ${t('map.mobile_provider')}`}
        </p>
        {point ? (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => mapRef.current?.setView(point, 15)}
                className="px-3 py-1.5 rounded-pill text-[12.5px] bg-surface-alt border border-border">📍 {t('map.show_location')}</button>
              <a href={directionsUrl(point[0], point[1])} target="_blank" rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-pill text-[12.5px] bg-surface-alt border border-border">🧭 {t('map.directions')}</a>
            </div>
            {provider.fixed_address && <div className="text-[12.5px] text-fg-muted">{provider.fixed_address}</div>}
            <div className="rounded-card overflow-hidden border border-border" style={{ height: 260 }}>
              <MapContainer ref={mapRef} center={point} zoom={12} style={{ height: '100%', width: '100%' }}>
                <BaseTileLayer />
                <Marker position={point} icon={pinIcon} />
                {radius && <Circle center={point} radius={radius * 1000} pathOptions={{ color: '#0ea5e9', weight: 1, fillOpacity: 0.08 }} />}
              </MapContainer>
            </div>
          </>
        ) : (
          <div className="text-[12.5px] text-fg-subtle">{t('map.location_private')}</div>
        )}
      </div>
    </div>
  );
}
