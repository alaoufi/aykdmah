// Each item declares the permission its admin section needs. The sidebar
// hides items the current admin can't reach (super admin sees them all).
// AYK-392 (the owner: «رتّب قائمة الإدارة، لا تجعلها متناثرة؛ اجمع المتقارب داخل بعض»): every
// section sits with its kind: people, work between them, professions, money, places, settings.
export const NAV_GROUPS = [
  {
    label: 'admin.overview',
    items: [
      // AYK-346 (the owner): the control home opens for every member of the administration; it shows
      // the figures only with «dashboard.view», otherwise the sections this member may open.
      { to: '/admin', icon: '📊', labelKey: 'admin.dashboard', end: true, perm: null },
      { to: '/admin/marketing', icon: '📈', labelKey: 'marketing.title', perm: 'dashboard.view' },
      { to: '/admin/traffic', icon: '🧭', label: 'مصادر الزوار والمناطق', perm: 'dashboard.view' }, // AYK-548
      { to: '/admin/guide', icon: '📖', labelKey: 'help.admin_book_title', perm: null },
    ],
  },
  {
    // AYK-271 (the owner's request): one "Reports" section near the top for every report.
    label: 'admin.reports_group',
    items: [
      { to: '/admin/maintenance', icon: '🧹', label: 'الصيانة الدورية', perm: 'activity_logs.view' }, // AYK-550
      { to: '/admin/security', icon: '🛡️', labelKey: 'admin.security_report', perm: 'activity_logs.view' },
      { to: '/admin/reports/backups', icon: '🗄️', labelKey: 'admin.backups_report', perm: 'activity_logs.view' },
      { to: '/admin/activity-logs', icon: '📜', labelKey: 'admin.activity_logs',  perm: 'activity_logs.view' },
    ],
  },
  {
    // The people: accounts, providers, their identity checks, their balances and their messages to the administration.
    label: 'admin.users',
    items: [
      { to: '/admin/users',         icon: '👥', labelKey: 'admin.users',           perm: 'users.manage' },
      { to: '/admin/providers',     icon: '🧰', labelKey: 'admin.stats_providers', perm: 'users.manage' },
      { to: '/admin/verifications', icon: '🪪', labelKey: 'admin.verifications',   perm: 'verifications.review' },
      // AYK-464 (the owner: «وين أحصل صفحة تقرير رصيد المستخدمين؟ أضفها مع المستخدمين»).
      { to: '/admin/marketers',     icon: '💳', labelKey: 'admin.marketers',       perm: 'wallets.manage' },
      // AYK-505 (the owner: «اجمع المتشابهات: المستخدمين ورصيد المستخدمين ورسائل المستخدمين»): the users' messages sit with the users.
      { to: '/admin/support',       icon: '📨', labelKey: 'support.admin_title',   perm: 'users.manage' },
      // AYK-530: messages from the administration to providers (one, a profession, everyone). Arabic only (the admin area).
      { to: '/admin/broadcasts',    icon: '📣', label: 'مراسلة مقدمي الخدمة',        perm: 'users.manage' },
    ],
  },
  {
    // The work between them: requests, then what follows them (talk, calls, reviews, disputes).
    label: 'admin.nav_work',
    items: [
      { to: '/admin/requests',      icon: '📋', labelKey: 'admin.requests',              perm: 'requests.manage' },
      { to: '/admin/conversations', icon: '💬', labelKey: 'admin.conversations_monitor', perm: 'conversations.read' },
      { to: '/admin/calls',         icon: '📞', labelKey: 'calls.admin.title',           perm: 'conversations.read' },
      { to: '/admin/reviews',       icon: '⭐', labelKey: 'admin.reviews',               perm: 'reviews.manage' },
      { to: '/admin/disputes',      icon: '⚖️', labelKey: 'dispute.admin_title',         perm: 'disputes.manage' },
    ],
  },
  {
    // What is offered: professions and their services.
    label: 'admin.nav_catalog',
    items: [
      { to: '/admin/categories', icon: '🗂️', labelKey: 'admin.categories', perm: 'categories.manage' },
      { to: '/admin/services',   icon: '🛠️', labelKey: 'admin.services',   perm: 'services.manage' },
      { to: '/admin/dialect',    icon: '🗣️', labelKey: 'admin.dialect.title', perm: 'services.manage' },
    ],
  },
  {
    // Money: what is paid (subscriptions, badges, paid ads) and the wallets.
    label: 'admin.nav_money',
    items: [
      { to: '/admin/plans',   icon: '💎', labelKey: 'admin.plans',          perm: 'plans.manage' },
      { to: '/admin/badges',  icon: '🏅', labelKey: 'admin.badges',         perm: 'badges.manage' },
      { to: '/admin/ads',     icon: '📣', labelKey: 'admin.ads',            perm: 'ads.manage' },
      { to: '/admin/wallets', icon: '💰', labelKey: 'wallet.admin.title',   perm: 'wallets.manage' },
    ],
  },
  {
    // Places: countries, regions, cities and districts.
    label: 'admin.nav_places',
    items: [
      { to: '/admin/countries', icon: '🌍', labelKey: 'admin.countries', perm: 'countries.manage' },
      { to: '/admin/locations', icon: '🗺️', labelKey: 'admin.locations', perm: 'locations.manage' },
    ],
  },
  {
    label: 'admin.settings',
    items: [
      { to: '/admin/settings',     icon: '⚙️', labelKey: 'admin.settings',     perm: 'settings.manage' },
      { to: '/admin/texts',        icon: '🔤', labelKey: 'admin.texts.title',  perm: 'texts.manage' },
      { to: '/admin/form-fields',  icon: '🧩', labelKey: 'admin.form_fields.title', perm: 'settings.manage' },
      { to: '/admin/menu-layout',  icon: '🧭', labelKey: 'admin.menu_layout.title', perm: 'settings.manage' }, // AYK-410
      { to: '/admin/integrations', icon: '🔌', labelKey: 'admin.integrations', perm: 'integrations.manage' },
      // AYK-532: the domain-ownership token for the Saudi Business Center (its own permission).
      { to: '/admin/domain-verification', icon: '✅', label: 'إثبات ملكية النطاق', perm: 'domain.verify' },
    ],
  },
];

// The sections one member may open (super administrators: all), in menu order.
export function allowedSections(hasPermission) {
  return NAV_GROUPS.flatMap(g => g.items).filter(it => it.perm && hasPermission(it.perm));
}
