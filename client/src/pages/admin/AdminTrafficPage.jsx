import { useCallback, useEffect, useMemo, useState } from 'react';
import api, { apiError } from '../../services/api';
import AdminPageHeader from '../../components/admin/AdminPageHeader';

// AYK-548 (the owner: «مصادر الزوار ومناطقهم للتسويق، وأي إحصائيات تفيد التسويق والانتشار، مرتبة»). Where the visitors come
// from and where they are, with three colours: real, quick exit, suspicious. No address is kept. Arabic only.
const PERIODS = [[1, 'اليوم'], [7, '7 أيام'], [30, '30 يومًا'], [90, '90 يومًا']];
const SOURCES = { direct: 'مباشر (فتح الرابط)', tiktok: 'تيك توك', snapchat: 'سناب شات', instagram: 'إنستغرام', facebook: 'فيسبوك', x: 'إكس (تويتر)', youtube: 'يوتيوب', google: 'قوقل', whatsapp: 'واتساب', telegram: 'تيليجرام', bing: 'بنق', linkedin: 'لينكدإن' };
const NETWORKS = { operator: 'شركة اتصالات', datacenter: 'مركز بيانات (غالبًا آلي)', unknown: 'مزوّد آخر / غير معروف' };
const DEVICES = { mobile: 'جوال', tablet: 'تابلت', desktop: 'كمبيوتر' };
const sourceLabel = key => SOURCES[key] || (String(key).startsWith('site:') ? `موقع: ${String(key).slice(5)}` : key);
const countryLabel = key => { try { return key && key !== '—' ? new Intl.DisplayNames(['ar'], { type: 'region' }).of(key) || key : '—'; } catch (_) { return key; } };
const SECTIONS = [
  ['source', 'المصدر', sourceLabel], ['region', 'المنطقة', k => k], ['city', 'المدينة (تقريبية)', k => k], ['country', 'الدولة', countryLabel],
  ['campaign', 'الحملة', k => k], ['in_app', 'مكان فتح الرابط', k => (k === '—' ? 'متصفح عادي' : `داخل ${sourceLabel(k)}`)],
  ['device', 'الجهاز', k => DEVICES[k] || k], ['network', 'نوع الشبكة', k => NETWORKS[k] || k],
  ['hour', 'ساعات اليوم (بتوقيت الرياض)', k => `${k}:00`], ['day', 'الأيام', k => k],
];
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

function Bar({ row, label, max }) {
  const width = max ? (row.total / max) * 100 : 0;
  return (
    <div className="py-1.5" data-testid="traffic-row">
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <b className="text-slate-800 truncate">{label}</b>
        <span className="text-slate-500 shrink-0">{row.total} · <span className="text-emerald-700">{row.real} حقيقي</span>{row.signups ? ` · ${row.signups} سجّل` : ''}</span>
      </div>
      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden mt-1" style={{ width: `${Math.max(width, 3)}%` }} role="img"
        aria-label={`حقيقي ${row.real} وخروج سريع ${row.quick} ومشكوك فيه ${row.suspect}`}>
        <div className="flex h-full">
          <span className="bg-emerald-500" style={{ width: `${pct(row.real, row.total)}%` }} />
          <span className="bg-amber-400" style={{ width: `${pct(row.quick, row.total)}%` }} />
          <span className="bg-rose-500" style={{ width: `${pct(row.suspect, row.total)}%` }} />
        </div>
      </div>
    </div>
  );
}

export default function AdminTrafficPage() {
  const [days, setDays] = useState(7);
  const [source, setSource] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    return api.get('/admin/traffic', { params: { days, source: source || undefined } }).then(res => setData(res.data.data)).catch(e => { setError(apiError(e)); setData(null); });
  }, [days, source]);
  useEffect(() => { load(); }, [load]);

  const notes = useMemo(() => {
    if (!data || !data.totals.sessions) return [];
    const list = [];
    const topRegion = data.groups.region.find(r => r.key !== 'غير معروف' && r.real > 0);
    if (topRegion) list.push(`أكثر منطقة بزوار حقيقيين: ${topRegion.key} (${topRegion.real} من ${data.totals.real} حقيقي).`);
    const topSource = data.groups.source.find(r => r.real > 0);
    if (topSource) list.push(`أفضل مصدر بزوار حقيقيين: ${sourceLabel(topSource.key)} (${topSource.real}، ونسبة الحقيقي فيه ${pct(topSource.real, topSource.total)}%).`);
    const tiktok = data.groups.source.find(r => r.key === 'tiktok');
    if (tiktok) list.push(`من زيارات تيك توك: ${pct(tiktok.real, tiktok.total)}% حقيقي، ${pct(tiktok.quick, tiktok.total)}% خروج سريع، ${pct(tiktok.suspect, tiktok.total)}% مشكوك فيه.`);
    const topHour = [...data.groups.hour].sort((a, b) => b.real - a.real)[0];
    if (topHour && topHour.real > 0) list.push(`أنسب وقت للنشر: نحو الساعة ${topHour.key}:00 بتوقيت الرياض (أكثر الزوار الحقيقيين).`);
    if (data.totals.suspect) list.push(`${pct(data.totals.suspect, data.totals.sessions)}% من الزيارات مشكوك فيها (آلية أو من مراكز بيانات)، فلا تعتمد عليها في قياس الانتشار.`);
    if (!data.groups.campaign.some(r => r.key !== '—')) list.push('لا حملات مسمّاة بعد: أضف ?utm_source=tiktok&utm_campaign=اسم_الحملة لرابط كل إعلان لتعرف أي حملة تجلب أكثر.');
    return list;
  }, [data]);

  const f = data?.funnel;
  return (
    <div className="space-y-3" data-testid="admin-traffic">
      <AdminPageHeader title="مصادر الزوار والمناطق" />
      <div className="flex flex-wrap items-center gap-2" data-testid="traffic-filters">
        {PERIODS.map(([value, text]) => (
          <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)} data-testid={`traffic-days-${value}`}
            className={`px-3 py-1.5 rounded-pill text-[12.5px] border ${days === value ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-200'}`}>{text}</button>
        ))}
        <select className="select !w-auto text-[12.5px]" value={source} onChange={e => setSource(e.target.value)} aria-label="المصدر" data-testid="traffic-source-filter">
          <option value="">كل المصادر</option>
          {(data?.sources || []).map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
        </select>
      </div>
      {error && <div role="alert" className="text-rose-700 text-[13px]">{error}</div>}
      {!data && !error && <div className="text-[13px] text-slate-500">جارٍ التحميل…</div>}
      {data && (
        <>
          <section className="grid grid-cols-2 md:grid-cols-5 gap-2" data-testid="traffic-totals">
            {[['الزيارات', data.totals.sessions, ''], ['زوار مختلفون', data.totals.visitors, ''], ['حقيقي متفاعل', data.totals.real, `${pct(data.totals.real, data.totals.sessions)}%`],
              ['خروج سريع', data.totals.quick, `${pct(data.totals.quick, data.totals.sessions)}%`], ['مشكوك فيه', data.totals.suspect, `${pct(data.totals.suspect, data.totals.sessions)}%`]].map(([label, value, share]) => (
              <div key={label} className="bg-white rounded-card border border-slate-100 p-3 text-center">
                <div className="text-[22px] font-extrabold text-slate-900">{value}</div>
                <div className="text-[12px] text-slate-500">{label}{share ? ` · ${share}` : ''}</div>
              </div>
            ))}
          </section>
          <div className="text-[11.5px] text-slate-500 flex flex-wrap gap-3">
            <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 align-middle" /> حقيقي: لمس أو مرّر أو بقي 10 ثوانٍ أو فتح صفحتين</span>
            <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400 align-middle" /> خروج سريع</span>
            <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 align-middle" /> مشكوك فيه: مركز بيانات أو آلي أو أكثر من 30 زيارة في اليوم</span>
          </div>
          {notes.length > 0 && (
            <section className="bg-white rounded-card border border-emerald-200 p-3" data-testid="traffic-notes">
              <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">ملاحظات للتسويق</h2>
              <ul className="m-0 ps-5 text-[13px] text-slate-700 space-y-0.5">{notes.map(n => <li key={n}>{n}</li>)}</ul>
            </section>
          )}
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="traffic-funnel">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-2">رحلة التسجيل</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-center text-[13px]">
              <div><b className="text-[18px]">{f.opened}</b><div className="text-slate-500">فتحوا نموذج التسجيل</div></div>
              <div><b className="text-[18px]">{f.requested}</b><div className="text-slate-500">طلبوا رمز التحقق ({pct(f.requested, f.opened)}%)</div></div>
              <div><b className="text-[18px]">{f.completed}</b><div className="text-slate-500">أتمّوا التسجيل ({pct(f.completed, f.opened)}%)</div></div>
              <div><b className="text-[18px] text-rose-700">{f.failed}</b><div className="text-slate-500">تعذّر عليهم</div></div>
            </div>
            {f.errors.length > 0 && (
              <ul className="m-0 mt-2 ps-5 text-[12.5px] text-slate-700">{f.errors.map(e => <li key={e.message}>{e.message} <b>({e.n})</b></li>)}</ul>
            )}
          </section>
          {SECTIONS.map(([key, title, label]) => {
            const rows = data.groups[key] || [];
            const max = Math.max(1, ...rows.map(r => r.total));
            return (
              <section key={key} className="bg-white rounded-card border border-slate-100 p-3" data-testid={`traffic-${key}`}>
                <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">{title}</h2>
                {rows.length === 0 ? <div className="text-[12.5px] text-slate-400">لا بيانات بعد.</div> : rows.map(row => <Bar key={row.key} row={row} label={label(row.key)} max={max} />)}
              </section>
            );
          })}
          <p className="text-[11.5px] text-slate-500 m-0">
            لا يُحفظ عنوان الـIP؛ يُقرأ مكان الزائر منه على الخادم ثم يُترك. المدينة تقريبية خاصة على شبكات الجوال (كثير منها يخرج من الرياض أو جدة)، والدولة أدق.
            {' '}<a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="text-brand-700">IP Geolocation by DB-IP</a> (CC BY 4.0).
          </p>
        </>
      )}
    </div>
  );
}
