import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getPublicStats } from '../../services/serviceService';

// AYK-551 (the owner: «اسفل الموقع اعمل احصائية فوق الزوار: عدد طالبي الخدمة، عدد مقدمي الخدمة»): the number of
// clients and providers, in the footer above the visitors counter. Same numbers as the home page strip: they come
// from the cached /stats/public (accounts that are active, not deleted and not hidden), so nothing new is queried.
const REFRESH_MS = 5 * 60 * 1000;

export default function MemberCounts({ className = '' }) {
  const { t, i18n } = useTranslation();
  const [s, setS] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () => getPublicStats().then((d) => { if (alive) setS(d); }).catch(() => {});
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  if (!s || s.clients == null || s.providers == null) return null;
  const n = (v) => Number(v || 0).toLocaleString(i18n.resolvedLanguage);
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] ${className}`} data-testid="member-counts">
      <span>🙋 {t('footer.members_clients')}: <b data-testid="member-clients">{n(s.clients)}</b></span>
      <span>🛠️ {t('footer.members_providers')}: <b data-testid="member-providers">{n(s.providers)}</b></span>
    </div>
  );
}
