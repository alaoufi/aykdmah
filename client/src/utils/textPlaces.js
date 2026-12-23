// AYK-563 (the owner: «يكون فقط النص المعروض وتعريف بمكانه»): where a text of «نصوص الموقع» shows, in plain Arabic,
// instead of its internal English name. The place comes from the text's section; the kind of text (a title, a
// button, a hint…) from the words of its name. Administration only, so Arabic and not in the language files.
const SECTIONS = {
  common: 'كلمات عامة في كل الموقع',
  nav: 'القائمة الرئيسية وشريط التنقل',
  language: 'قائمة اختيار اللغة',
  theme: 'قائمة اختيار المظهر والألوان',
  home: 'الصفحة الرئيسية',
  location: 'حقول المكان',
  auth: 'الدخول وإنشاء الحساب',
  request: 'صفحات الطلب',
  offer: 'عروض الأسعار على الطلب',
  status: 'حالات الطلب والعرض',
  category: 'أسماء المهن الأساسية',
  profile: 'صفحة «حسابي»',
  chat: 'المحادثات',
  tracking: 'التتبع المباشر على الخريطة',
  verify: 'صفحة توثيق الحساب',
  integration: 'صفحة التكاملات',
  provider: 'إعدادات مقدم الخدمة وصفحته',
  review: 'التقييمات',
  dispute: 'النزاعات',
  subscription: 'باقات الاشتراك',
  notification: 'قائمة الإشعارات داخل الموقع',
  admin: 'لوحة الإدارة',
  errors: 'رسائل الخطأ العامة',
  catalog: 'صفحة الخدمات والمهن',
  footer: 'أسفل الموقع',
  promote: 'صفحة «أعلن عن خدمتك»',
  badge: 'صفحة الشارات',
  policy: 'سياسة الخصوصية والشروط',
  geo: 'أسماء الدول',
  meta: 'وصف الموقع في محركات البحث',
  help: 'دليل الاستخدام',
  request_location: 'موقع التنفيذ في نموذج الطلب',
  map: 'الخريطة',
  calls: 'المكالمات الصوتية والمرئية',
  wallet: 'المحفظة والكوبون',
  test_checkout: 'صفحة الدفع التجريبية',
  opportunities: 'قائمة الفرص لمقدم الخدمة',
  availability: 'التوفر وأوقات العمل',
  brand: 'اسم الموقع ورقم الحساب',
  marketing: 'صفحة الإحصائيات والتسويق',
  push: 'تفعيل تنبيهات المكالمات على الجهاز',
  for_you: 'قسم «لك» في الرئيسية',
  market: 'قسم «سوقك في نطاقك»',
  work: 'صفحة «إعدادات عملي» لمقدم الخدمة',
  requester: 'لوحة طالب الخدمة ودليل مقدمي الخدمة',
  subrules: 'قواعد الاشتراك الشهري',
  support: 'الدعم الفني والشكاوى',
  permissions: 'أذونات الجهاز',
  app_update: 'نافذة «تحديث التطبيق مطلوب»',
  update: 'رسالة اكتمال التحديث',
  tone: 'مستوى صوت التنبيهات',
  manage: 'تبويبا النشطة والأرشيف',
  directory: 'دليلي (الأسماء المحفوظة)',
  account_delete: 'حذف الحساب',
  dialog: 'نوافذ التنبيه والتأكيد',
  join: 'صفحة الانضمام والتسجيل السريع',
  problem: 'نافذة «لم يكتمل الإجراء»',
  backups_report: 'تقرير النسخ الاحتياطية',
  signup_guide: 'دليل التسجيل',
  share_provider: 'مشاركة صفحة مقدم الخدمة',
  provider_contact: 'أرقام التواصل في صفحة مقدم الخدمة',
  provider_page: 'صفحة مقدم الخدمة العامة',
  coverage: 'نطاق التغطية في بطاقة مقدم الخدمة',
  share: 'نافذة المشاركة',
  ads: 'الإعلانات',
  ad_image: 'تنبيه مقاس صورة الإعلان',
  contact_privacy: 'خصوصية التواصل',
  understand: 'مربع «اكتب طلبك بلهجتك»',
  contact_intro: 'تعريف الطرف الآخر عند التواصل',
  profession_suggest: 'اقتراح مهنة غير مدرجة',
  notif_text: 'نصوص الإشعارات في قائمة الإشعارات',
  app: 'إشعارات تطبيق الجوال',
};

// The server's own texts (`server.<name>`): what kind of message it is, from the first word of its name.
const SERVER_KINDS = [
  [/^notif_/, 'إشعار يصل العضو'],
  [/^push_/, 'إشعار على الهاتف'],
  [/^flow_|^request_flow/, 'رسائل متابعة الطلب بعد الاتفاق'],
  [/^deny_/, 'رسالة رفض'],
  [/^ad_/, 'رسائل الإعلانات'],
  [/^request_/, 'رسائل الطلبات'],
  [/^account_|^role_|^password_|^phone_|^user_/, 'رسائل الحساب والدخول'],
  [/^badge_/, 'رسائل الشارات'],
  [/^upload_|^file_/, 'رسائل رفع الملفات'],
  [/^provider_|^profession_/, 'رسائل مقدم الخدمة والمهن'],
  [/^dispute_/, 'رسائل النزاعات'],
  [/^support_/, 'رسائل الدعم الفني'],
  [/^review_/, 'رسائل التقييم'],
  [/^offer_/, 'رسائل عروض الأسعار'],
  [/^chat_|^cannot_chat/, 'رسائل المحادثات'],
  [/^directory_/, 'رسائل «دليلي»'],
  [/^sms_|^verification_/, 'رسائل رمز التحقق'],
  [/^sub_|^subscription_/, 'رسائل الاشتراك'],
  [/^warranty_/, 'رسائل الضمان'],
  [/^translation_/, 'رسائل الترجمة'],
  [/^too_|^busy_/, 'رسالة كثرة المحاولات'],
];

// The kind of text, from the words of its name (the last ones win: «…_title», «…_hint», «…_ph»).
const KINDS = [
  [/(^|_)(ph|placeholder)$/, 'نص داخل الحقل'],
  [/(^|_)(title|heading|headline(_\d+)?)$/, 'عنوان'],
  [/(^|_)(subtitle|tagline|intro|desc|description|body|text|explainer)$/, 'نص شرح'],
  [/(^|_)(hint|help|note|tip|info)$/, 'تلميح'],
  [/(^|_)(btn|button|cta|action|submit|save|send|cancel|confirm|retry|open|close|add|edit|delete|remove)$/, 'زر'],
  [/(^|_)(label|name)$/, 'اسم حقل'],
  [/(^|_)(empty|none|no_results|not_found)$/, 'رسالة القائمة الفارغة'],
  [/(^|_)(error|failed|invalid|required|wrong|denied|blocked)$/, 'رسالة خطأ'],
  [/(^|_)(done|saved|success|sent|updated|deleted|copied|added)$/, 'رسالة نجاح'],
  [/(^|_)(confirm_.*|.*_confirm|warning|warn)$/, 'رسالة تأكيد أو تحذير'],
  [/(^|_)(tab|nav|menu|link)$/, 'عنصر في قائمة أو تبويب'],
  [/(^|_)(badge|chip|pill|status|state)$/, 'شارة أو حالة'],
  [/(^|_)(aria|alt|sr)(_|$)/, 'نص لقارئ الشاشة'],
];

function kindOf(name) {
  for (const [pattern, label] of KINDS) if (pattern.test(name)) return label;
  return '';
}

// «الصفحة الرئيسية · عنوان», «رسائل الخادم · إشعار يصل العضو»…
export function textPlace(key) {
  const parts = String(key || '').split('.');
  const section = parts[0];
  const name = parts[parts.length - 1] || '';
  if (section === 'server') {
    const kind = SERVER_KINDS.find(([pattern]) => pattern.test(name))?.[1] || 'رسالة بعد إجراء';
    return `رسائل الموقع · ${kind}`;
  }
  const place = SECTIONS[section] || 'نص في الموقع';
  const kind = kindOf(name);
  return kind ? `${place} · ${kind}` : place;
}
export const TEXT_SECTIONS = SECTIONS;
