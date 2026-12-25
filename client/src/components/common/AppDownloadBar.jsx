import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import usePublicSettings from '../../hooks/usePublicSettings';
import { thisLaunch, playStoreAppLink } from '../../utils/nativeApp';
import { FALLBACK_PLAY_URL } from '../../utils/shortLinks';

// AYK-578 (the owner: «عدد التنزيلات في قوقل بلاي ضعيف جدا كيف انشطه واجعله يحسب التنزيلات»): on an Android phone
// in the browser (or the site added to the home screen, which Google Play does not count), one thin bar offers the
// Google Play app; the button opens the Play Store app itself. «لاحقًا» hides it for two weeks on this device.
const KEY = 'ayk_app_bar_later';
const TWO_WEEKS = 14 * 24 * 3600 * 1000;
const later = () => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < TWO_WEEKS; } catch (_) { return false; } };

export default function AppDownloadBar() {
  const { t } = useTranslation();
  const { settings } = usePublicSettings();
  const [hidden, setHidden] = useState(later);
  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  if (hidden || !android || thisLaunch().version) return null;
  let web = FALLBACK_PLAY_URL;
  try { const url = new URL(String(settings.google_play_url || '')); if (url.protocol === 'https:' && url.hostname === 'play.google.com') web = url.href; } catch (_) { /* the app's own page */ }
  const dismiss = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch (_) { /* private mode */ } setHidden(true); };
  return (
    <div className="bg-primary text-white" role="region" aria-label={t('app_bar.install')} data-testid="app-download-bar">
      <div className="max-w-7xl mx-auto px-3 py-1.5 flex items-center gap-2 text-[13px]">
        <span aria-hidden="true" className="text-[18px]">📲</span>
        <span className="flex-1 min-w-0 leading-snug">{t('app_bar.text')}</span>
        <a href={playStoreAppLink(web)} className="shrink-0 rounded-pill bg-white text-primary font-extrabold px-3 py-1 no-underline" data-testid="app-download-go">{t('app_bar.install')}</a>
        <button type="button" onClick={dismiss} className="shrink-0 bg-transparent border-0 text-white/90 underline cursor-pointer text-[13px] min-h-[40px] px-2" data-testid="app-download-later">{t('app_bar.later')}</button>
      </div>
    </div>
  );
}
