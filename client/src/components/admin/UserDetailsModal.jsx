import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import { getUserDetails } from '../../services/adminService';
import { apiError } from '../../services/api';
import { formatDate } from '../../utils/formatters';

// AYK-549 (the owner: «ما فيه تفاصيل في النقاط الثلاث، وفي بيانات المستخدم ما فيه مهنة»). One account in full for the administration:
// who, where, what a provider offers (the professions and the services under each), what they asked for and is still waiting,
// and their activity. Read only. Arabic only, as the whole administration.
const ROLES = { client: 'طالب خدمة', provider: 'مقدم خدمة', admin: 'إدارة' };
const VERIFY = { verified: 'موثّق', pending: 'قيد المراجعة', rejected: 'مرفوض', none: 'غير موثّق' };
const SUGGESTION = { pending: 'بانتظار الموافقة', approved: 'تمت الموافقة', rejected: 'مرفوضة' };

function Row({ label, children, testId }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100 text-[13px]" data-testid={testId}>
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className="text-slate-900 font-semibold text-end break-words min-w-0">{children}</span>
    </div>
  );
}

// The professions block: shared by the details and the edit window.
export function ProvidersProfessions({ data }) {
  const professions = data?.provider?.professions || [];
  const suggestions = (data?.provider?.suggestions || []).filter(s => s.status === 'pending');
  return (
    <div data-testid="user-professions" className="space-y-1.5">
      {professions.length === 0 ? (
        <div className="rounded-card bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2 text-[12.5px]" data-testid="user-no-profession">
          ⚠️ <b>بلا مهنة</b> — لم يختر هذا الحساب مهنة من القائمة.
          {suggestions.length > 0 && <> كتب بنفسه: <b>{suggestions.map(s => `«${s.name}»`).join('، ')}</b> (تنتظر موافقتك في «المهن»).</>}
        </div>
      ) : professions.map(p => (
        <div key={p.id || p.name} className="rounded-card border border-slate-200 px-3 py-2" data-testid="user-profession">
          <div className="font-bold text-[13px] text-slate-900">🧰 {p.name}</div>
          {p.services.length > 0 && <div className="text-[12px] text-slate-600 mt-0.5">{p.services.map(s => s.name).join('، ')}</div>}
        </div>
      ))}
      {professions.length > 0 && suggestions.length > 0 && (
        <div className="text-[12px] text-amber-800">وكتب مهنة أخرى بانتظار الموافقة: {suggestions.map(s => `«${s.name}»`).join('، ')}</div>
      )}
    </div>
  );
}

export default function UserDetailsModal({ userId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!userId) return undefined;
    let alive = true;
    setData(null); setError('');
    getUserDetails(userId).then(res => { if (alive) setData(res.data || res); }).catch(e => { if (alive) setError(apiError(e)); });
    return () => { alive = false; };
  }, [userId]);
  const u = data?.user; const p = data?.provider?.profile;
  const isProvider = u?.role === 'provider' || Number(u?.also_client) === 1;
  return (
    <Modal open={!!userId} onClose={onClose} title={u ? `تفاصيل المستخدم — ${u.referral_code || u.id}` : 'تفاصيل المستخدم'}
      footer={<button type="button" onClick={onClose} className="px-4 py-2 rounded-pill bg-white hover:bg-slate-100 text-slate-700 text-[13px] font-semibold border border-slate-200" data-testid="user-details-close">إغلاق</button>}>
      <div data-testid="user-details" className="space-y-3">
        {error && <div role="alert" className="text-rose-700 text-[13px]">{error}</div>}
        {!u && !error && <div className="text-[13px] text-slate-500">جارٍ التحميل…</div>}
        {u && (
          <>
            <section>
              <h3 className="text-[13px] font-extrabold text-slate-800 m-0 mb-1">الحساب</h3>
              <Row label="الاسم">{u.full_name}</Row>
              <Row label="رقم الحساب">{u.referral_code || u.id}</Row>
              <Row label="النوع">{ROLES[u.role] || u.role}{Number(u.is_admin) === 1 ? ' + صلاحية إدارية' : ''}{Number(u.also_client) === 1 ? ' (وطالب خدمة)' : ''}</Row>
              <Row label="الجوال">{u.phone}</Row>
              <Row label="البريد">{u.email}</Row>
              <Row label="اسم المستخدم">{u.username}</Row>
              <Row label="معرّف فيسبوك">{u.facebook_id}</Row>
              <Row label="الحالة">{u.is_blocked ? 'محظور' : u.is_active ? 'نشط' : 'غير نشط'}{u.hidden_at ? ' · مخفي' : ''}{u.is_verified ? ' · مفعّل' : ''}</Row>
              <Row label="المدينة">{[u.city_name, u.district_name].filter(Boolean).join('، ')}</Row>
              <Row label="لغة الحساب">{u.ui_lang}</Row>
              <Row label="تاريخ التسجيل">{formatDate(u.created_at, true)}</Row>
              <Row label="آخر ظهور">{u.last_seen_at ? formatDate(u.last_seen_at, true) : ''}</Row>
            </section>
            {isProvider && (
              <section>
                <h3 className="text-[13px] font-extrabold text-slate-800 m-0 mb-1">المهنة والخدمات</h3>
                <ProvidersProfessions data={data} />
                {p && (
                  <div className="mt-2">
                    <Row label="اسم النشاط (قديم، لا يُعرض)">{p.business_name}</Row>
                    <Row label="نبذة">{p.bio}</Row>
                    <Row label="سنوات الخبرة">{p.experience_years ? `${p.experience_years}` : ''}</Row>
                    <Row label="نطاق الخدمة">{p.service_radius_km ? `${p.service_radius_km} كم` : ''}</Row>
                    <Row label="التوثيق">{VERIFY[p.verification_status] || p.verification_status}</Row>
                    <Row label="التقييم">{Number(p.rating_count) ? `${Number(p.rating_avg).toFixed(1)} (${p.rating_count})` : ''}</Row>
                    <Row label="طلبات منفّذة">{Number(p.completed_orders) ? `${p.completed_orders}` : ''}</Row>
                  </div>
                )}
              </section>
            )}
            <section>
              <h3 className="text-[13px] font-extrabold text-slate-800 m-0 mb-1">النشاط</h3>
              <Row label="طلبات كتبها" testId="user-activity-requests">{data.activity.requests ?? '—'}</Row>
              {u.role === 'provider' && <Row label="عروض قدّمها" testId="user-activity-offers">{data.activity.offers ?? '—'}</Row>}
            </section>
            {data.provider?.suggestions?.length > 0 && (
              <section>
                <h3 className="text-[13px] font-extrabold text-slate-800 m-0 mb-1">مهن اقترحها</h3>
                {data.provider.suggestions.map(s => <Row key={`${s.name}-${s.created_at}`} label={`«${s.name}»`}>{SUGGESTION[s.status] || s.status} · {formatDate(s.created_at)}</Row>)}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
