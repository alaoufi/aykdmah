import { useCallback, useEffect, useState } from 'react';
import api, { apiError } from '../../services/api';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import AvatarShrinkPanel from '../../components/admin/AvatarShrinkPanel';
import { useAuth } from '../../hooks/useAuth';
import AdminButton from '../../components/admin/AdminButton';
import { formatDate } from '../../utils/formatters';

// AYK-550 (the owner: «الصيانة الدورية: فحص الروابط والإحصائيات والبيانات الناقصة وتنظيف القاعدة والتأكد من ربط كل الـAPI حتى OTP»).
// The report of the daily maintenance (02:40 Riyadh time) and «افحص الآن». Green = fine, amber = look at it, red = a service the site
// depends on is not working. Arabic only.
const GROUPS = [['links', 'الروابط والتكاملات (حتى رمز التحقق OTP)'], ['stats', 'تطابق الإحصائيات'], ['data', 'بيانات ناقصة أو يتيمة']];
const TITLES = {
  sms_link: 'رابط مزوّد الرسائل', sms_provider: 'مزوّد الرسائل الفعّال واسم المرسل', otp_delivery: 'وصول رموز التحقق (OTP)', otp_text: 'نص رسالة التحقق', integrations: 'أدوات الربط المفعّلة',
  push: 'الإشعارات (المتصفح والتطبيق)', media_storage: 'تخزين الصور (R2)', calls_server: 'خادم المكالمات', visitor_tracking: 'تسجيل مصادر الزوار', geo_data: 'قاعدة مدن الزوار',
  providers_vs_profiles: 'مقدمو الخدمة المعلنون وملفاتهم', requests_by_status: 'الطلبات وحالاتها', public_vs_total: 'الإحصائيات المعلنة مقابل الإجمالي', offers_counter: 'عدّاد العروض في الطلبات',
  providers_without_profession: 'مقدمو خدمة بلا مهنة', users_without_contact: 'حسابات بلا جوال ولا بريد', duplicate_phones: 'أرقام جوال مكررة', requests_broken_refs: 'طلبات مرتبطة بمحذوف',
  offers_orphans: 'عروض يتيمة', conversations_incomplete: 'محادثات ناقصة الأطراف', categories_without_services: 'مهن بلا خدمات', missing_translations: 'ترجمات ناقصة', stale_suggestions: 'مهن مقترحة متأخرة', test_accounts: 'حسابات تجريبية',
};
const LAMP = { ok: ['bg-emerald-500', 'سليم'], warn: ['bg-amber-400', 'ملاحظة'], fail: ['bg-rose-500', 'خلل'] };

export default function AdminMaintenancePage() {
  const { hasPermission } = useAuth();
  const canShrink = hasPermission('users.manage');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get('/admin/maintenance').then(res => setData(res.data.data)).catch(e => setError(apiError(e))), []);
  useEffect(() => { load(); }, [load]);
  const runNow = async () => {
    setBusy(true); setError('');
    try { setData((await api.post('/admin/maintenance/run', {}, { timeout: 120000, quiet: true })).data.data); } catch (e) { setError(apiError(e)); } finally { setBusy(false); }
  };
  const latest = data?.latest;
  return (
    <div className="space-y-3" data-testid="admin-maintenance">
      <AdminPageHeader title="الصيانة الدورية">
        <AdminButton variant="primary" loading={busy} disabled={busy} testId="maintenance-run" onClick={runNow}>🔍 افحص الآن</AdminButton>
      </AdminPageHeader>
      {/* AYK-568: the saved profile photos made smaller (shown only to accounts with the users permission). */}
      {canShrink && <AvatarShrinkPanel />}
      {error && <div role="alert" className="text-rose-700 text-[13px]">{error}</div>}
      {!data && !error && <div className="text-[13px] text-slate-500">جارٍ التحميل…</div>}
      {data && !latest && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-card p-3 text-[13px]" data-testid="maintenance-empty">
          لم تعمل الصيانة بعد. تعمل تلقائيًا كل يوم الساعة 2:40 فجرًا بتوقيت الرياض، أو اضغط «افحص الآن».
        </div>
      )}
      {latest && (
        <>
          <section className="grid grid-cols-3 gap-2 text-center" data-testid="maintenance-totals">
            {[['سليم', latest.ok, 'text-emerald-700'], ['ملاحظات', latest.warn, 'text-amber-700'], ['أعطال', latest.fail, 'text-rose-700']].map(([label, value, color]) => (
              <div key={label} className="bg-white rounded-card border border-slate-100 p-3">
                <div className={`text-[24px] font-extrabold ${color}`}>{value}</div>
                <div className="text-[12px] text-slate-500">{label}</div>
              </div>
            ))}
          </section>
          <p className="text-[12px] text-slate-500 m-0">آخر فحص: {formatDate(latest.started_at, true)} ({latest.trigger_by === 'schedule' ? 'تلقائي' : 'بطلب من الإدارة'})</p>
          {GROUPS.map(([group, title]) => (
            <section key={group} className="bg-white rounded-card border border-slate-100 p-3" data-testid={`maintenance-${group}`}>
              <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">{title}</h2>
              <ul className="m-0 p-0 list-none divide-y divide-slate-100">
                {latest.checks.filter(c => c.group === group).map(c => (
                  <li key={c.key} className="py-2 flex items-start gap-2.5" data-testid="maintenance-check" data-status={c.status}>
                    <span className={`mt-1.5 inline-block w-3 h-3 rounded-full shrink-0 ${LAMP[c.status]?.[0]}`} role="img" aria-label={LAMP[c.status]?.[1]} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-slate-900">{TITLES[c.key] || c.key}</div>
                      <div className="text-[12.5px] text-slate-600 break-words">{c.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="maintenance-cleaned">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">التنظيف (ما انتهت صلاحيته فقط)</h2>
            <ul className="m-0 ps-5 text-[12.5px] text-slate-700 space-y-0.5">
              {latest.cleaned.map(c => <li key={c.label}>{c.label}: <b>{c.error ? `تعذّر (${c.error})` : `${c.deleted} محذوف`}</b></li>)}
            </ul>
          </section>
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="maintenance-history">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">آخر الفحوص</h2>
            <ul className="m-0 p-0 list-none text-[12.5px] text-slate-700 divide-y divide-slate-100">
              {data.history.map(h => (
                <li key={h.id} className="py-1 flex gap-3 flex-wrap">
                  <span>{formatDate(h.started_at, true)}</span>
                  <span className="text-emerald-700">{h.ok} سليم</span><span className="text-amber-700">{h.warn} ملاحظة</span><span className="text-rose-700">{h.fail} عطل</span>
                  <span className="text-slate-400">{h.trigger_by === 'schedule' ? 'تلقائي' : 'يدوي'}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
