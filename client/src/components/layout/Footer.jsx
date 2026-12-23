import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import StoreBadges from '../home/StoreBadges';
import usePublicSettings, { subscriptionsOn, footerStatsOn } from '../../hooks/usePublicSettings';
import AdSlot from '../ads/AdSlot';
import VisitorCounter from './VisitorCounter';
import MemberCounts from './MemberCounts';
import SupportWhatsApp from '../support/SupportWhatsApp';
import { isHiddenText } from '../../i18n';
import { useAuth } from '../../hooks/useAuth';
import { canRequestService } from '../../utils/canRequest';

export default function Footer() {
  const { t } = useTranslation();
  const { settings } = usePublicSettings();
  const { user } = useAuth();
  // AYK-572: a provider-only account is sent from the requester's pages to its dashboard, so the footer
  // offers it the dashboard as home and no «اطلب الآن»; «إنشاء حساب» is for visitors only.
  const requester = !user || canRequestService(user);
  const year = new Date().getFullYear();
  // AYK-560: the visitors switch (visitors_public) hides the group too, for everyone, as the owner expects of it.
  const showStats = footerStatsOn(settings) && ![false, 'false', 0, '0'].includes(settings?.visitors_public ?? true);
  const contacts = [settings.support_phone, settings.support_email].filter(Boolean);
  // «للاستفسار» with the support WhatsApp number from the admin settings (AYK-214).
  const inquiry = String(settings.support_whatsapp || '').trim();

  const cols = [
    {
      title: t('footer.links'),
      links: [
        { to: requester ? '/' : '/provider', label: t('nav.home') },
        ...(requester ? [{ to: '/services', label: t('nav.services') }] : []),
        { to: '/providers/map', label: t('map.nav_link') },
        ...(requester ? [{ to: '/requests/new', label: t('nav.order_now') }] : []),
        { to: '/chat', label: t('nav.chat') },
        { to: '/profile', label: t('nav.profile') },
      ],
    },
    {
      title: t('auth.role_provider'),
      links: [
        ...(user ? [] : [{ to: '/register?role=provider', label: t('nav.register') }]),
        ...(subscriptionsOn(settings) ? [{ to: '/provider/subscription', label: t('nav.subscription') }] : []),
      ],
    },
    {
      title: t('footer.support'),
      links: [
        { to: '/guide', label: t('help.title') },
        { to: '/support', label: t('support.title') },
        { to: '/terms', label: t('footer.terms') },
        { to: '/privacy', label: t('footer.privacy') },
      ],
    },
  ];

  return (
    <footer className="site-footer text-white/75 pt-8 md:pt-14 md:pb-12">
      <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
        <AdSlot placement="footer" className="mb-8" />
        {/* AYK-341 (the owner): no logo here (it is in the bar at the top), the app downloads instead,
            and the links in columns side by side with the lines close together. */}
        <div className="grid grid-cols-3 md:grid-cols-12 gap-x-4 gap-y-6 md:gap-10">
          {cols.filter(c => c.links.length).map((c, i) => (
            <div key={i} className="md:col-span-2 min-w-0">
              <div className="text-white font-bold text-[14px] mb-2">{c.title}</div>
              <ul className="flex flex-col gap-1">
                {c.links.map((l) => (
                  <li key={l.to}>
                    <Link to={l.to} className="inline-block py-0.5 text-white/75 hover:text-white text-[13px] leading-snug transition no-underline">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {(contacts.length > 0 || inquiry) && <div className="col-span-3 md:col-span-2">
            <div className="text-white font-bold text-[14px] mb-2">{t('footer.contact')}</div>
            <ul className="flex flex-col gap-2 text-[13px] text-white/70">
              {inquiry && (
                <li data-testid="footer-inquiry" className="flex items-center gap-2">
                  {/* AYK-437: the WhatsApp icon to support, kept for support to review. */}
                  <SupportWhatsApp testId="footer-support-whatsapp" />
                  <span>{t('support.whatsapp_icon')}</span>
                </li>
              )}
              {contacts.map((contact) => <li key={contact}>{contact}</li>)}
            </ul>
          </div>}
          <StoreBadges footer className="col-span-3 md:col-span-4" />
        </div>

        <div className="mt-6 pt-4 border-t border-white/10 flex flex-col md:flex-row items-center justify-between gap-3 text-[12px] text-white/55">
          <div>
            {/* AYK-552: the whole line (its text and the link) goes when the owner hides it in «نصوص الموقع». */}
            {!isHiddenText(t('footer.branch_of_before')) && <div className="mb-1" data-testid="footer-branch-line">
              {t('footer.branch_of_before')} <a href="https://trbhh.sa" target="_blank" rel="noopener" className="text-white/80 hover:text-white underline font-bold">{t('footer.parent_site')}</a>
            </div>}
            {/* AYK-559 (the owner: «كل هذه المجموعة تخفى مع مفتاح»): one admin switch (footer_stats_visible) hides the whole
                group for everyone: the counts, the visitors counter, the copyright and the version. Visits are still
                counted while it is hidden (the counter stays mounted and only draws nothing). */}
            {showStats && <MemberCounts className="mb-1 text-white/70" />}
            <VisitorCounter className="mb-1 text-white/70" hidden={!showStats} />
            {showStats && <span data-testid="footer-copyright">
            © {year} {t('common.brand')}. {t('footer.all_rights_reserved')}.
            </span>}
            {/* AYK-562 (the owner: «رقم الإصدار ضروري يظهر»): the version always shows, also while the group is hidden. */}
            {/* The deployed release (commit and date), set by deploy/setup-server.sh. */}
            {import.meta.env.VITE_APP_VERSION && (
              <span className={`${showStats ? 'ms-2 ' : ''}text-white/40 text-[11px]`} data-testid="app-version">
                {showStats ? '· ' : ''}{t('footer.version')} <span dir="ltr" title={import.meta.env.VITE_APP_BUILD || undefined}>{import.meta.env.VITE_APP_VERSION}</span>
                {/* One number for everyone, the site's (owner's decision, AYK-284): what people use is the
                    site, on the web and inside the Android and iPhone apps alike, and it changes with every
                    release without the stores. The app's own number stays in the admin devices log. */}
              </span>
            )}
          </div>
          {/* AYK-560 (the owner: «اخفي الادارة ليس مكانها»): no admin link in the footer; it stays in the account menu and the profile page. */}
        </div>
      </div>
    </footer>
  );
}
