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
  ['source', 'مصدر الزيارات', sourceLabel], ['region', 'مناطق الزيارات', k => k], ['city', 'مدن الزيارات (تقريبية)', k => k], ['country', 'دول الزيارات', countryLabel],
  ['campaign', 'الحملات', k => k], ['in_app', 'مكان فتح الرابط', k => (k === '—' ? 'متصفح عادي' : `داخل ${sourceLabel(k)}`)],
  ['device', 'الجهاز', k => DEVICES[k] || k], ['network', 'نوع الشبكة', k => NETWORKS[k] || k],
];
const CLASS_LABEL = { real: 'حقيقي', quick: 'خروج سريع', suspect: 'مشكوك فيه' };
const CLASS_STYLE = { real: 'bg-emerald-50 text-emerald-700', quick: 'bg-amber-50 text-amber-700', suspect: 'bg-rose-50 text-rose-700' };
const riyadh = (value, options) => new Date(value).toLocaleString('ar-SA', { timeZone: 'Asia/Riyadh', ...options });
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

// Columns for a time axis: each column is one day or one hour, split in the three classes; the numbers are on top when there is room.
function Columns({ rows, labelOf, testId, showNumbers = true, single = false }) {
  const max = Math.max(1, ...rows.map(r => r.total));
  return (
    <div className="overflow-x-auto" data-testid={testId}>
      <div className="flex items-end gap-[3px] h-40 pt-4" style={{ minWidth: `${rows.length * 18}px` }}>
        {rows.map(row => (
          <div key={row.key} className="flex-1 min-w-[14px] h-full flex flex-col justify-end items-center" data-testid={`${testId}-col`}
            title={single ? `${labelOf(row.key)}: ${row.total} زائر` : `${labelOf(row.key)}: ${row.total} زيارة (${row.real} حقيقي، ${row.quick} خروج سريع، ${row.suspect} مشكوك فيه)`}>
            {showNumbers && row.total > 0 && <span className="text-[10px] text-slate-600 leading-none mb-0.5">{row.total}</span>}
            <div className="w-full flex flex-col-reverse rounded-t overflow-hidden" style={{ height: `${Math.max(row.total ? 4 : 0, (row.total / max) * 100)}%` }}>
              {single ? <span className="bg-slate-400" style={{ flexGrow: 1 }} /> : (<>
                <span className="bg-emerald-500" style={{ flexGrow: row.real }} />
                <span className="bg-amber-400" style={{ flexGrow: row.quick }} />
                <span className="bg-rose-500" style={{ flexGrow: row.suspect }} />
              </>)}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-[3px] border-t border-slate-200 mt-0.5" style={{ minWidth: `${rows.length * 18}px` }}>
        {rows.map((row, i) => (
          <span key={row.key} className="flex-1 min-w-[14px] text-center text-[9.5px] text-slate-500 pt-0.5">{rows.length > 31 && i % 7 !== 0 ? '' : labelOf(row.key)}</span>
        ))}
      </div>
    </div>
  );
}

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

  const hours = useMemo(() => {
    const byHour = new Map((data?.groups.hour || []).map(r => [r.key, r]));
    return Array.from({ length: 24 }, (_, h) => { const key = String(h).padStart(2, '0'); return byHour.get(key) || { key, total: 0, real: 0, quick: 0, suspect: 0, signups: 0 }; });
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
          {data.problems?.count > 0 && (
            <div role="alert" className="bg-rose-50 border border-rose-200 text-rose-800 rounded-card p-3 text-[12.5px]" data-testid="traffic-problems">
              تعذّر تسجيل {data.problems.count} زيارة منذ آخر تشغيل للخادم. آخر سبب: {data.problems.last_message}
            </div>
          )}
          {data.totals.sessions === 0 && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-card p-3 text-[13px]" data-testid="traffic-empty">
              <b>لا زيارات مسجّلة في هذه الفترة بعد.</b> يبدأ التسجيل من نشر هذه الصفحة، وتظهر الأرقام مع أول زيارات الزوار. حسابات الإدارة لا تُحسب، فلا تختبر الصفحة وأنت داخل بحساب الإدارة:
              افتح الموقع من متصفح خاص أو جوال آخر بلا تسجيل دخول، وبعد نحو نصف دقيقة حدّث هذه الصفحة. وفي الأسفل عدّاد الزوار اليومي القديم للتاريخ السابق.
            </div>
          )}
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
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="traffic-timeline">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">الزيارات حسب التاريخ</h2>
            <Columns rows={data.timeline} testId="traffic-days-chart" showNumbers={data.timeline.length <= 31}
              labelOf={key => (data.timeline.length <= 7 ? riyadh(`${key}T12:00:00+03:00`, { weekday: 'short', day: 'numeric' }) : key.slice(5))} />
          </section>
          {data.daily_counter?.some(r => r.total > 0) && (
            <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="traffic-counter">
              <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">زوار الموقع يوميًا (العدّاد العام)</h2>
              <p className="text-[11.5px] text-slate-500 m-0 mb-1">هذا العدّاد يسبق تسجيل المصادر والمناطق؛ فيه عدد الزوار فقط، بلا مصدر ولا مكان.</p>
              <Columns rows={data.daily_counter} testId="traffic-counter-chart" single showNumbers={data.daily_counter.length <= 31} labelOf={key => key.slice(5)} />
            </section>
          )}
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="traffic-hours">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-1">الزيارات حسب الساعة (بتوقيت الرياض)</h2>
            <Columns rows={hours} testId="traffic-hours-chart" labelOf={key => key} />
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
          <section className="bg-white rounded-card border border-slate-100 p-3" data-testid="traffic-recent">
            <h2 className="text-[14px] font-extrabold text-slate-800 m-0 mb-2">آخر الزيارات (التاريخ والوقت بتوقيت الرياض)</h2>
            {data.recent.length === 0 ? <div className="text-[12.5px] text-slate-400">لا زيارات بعد.</div> : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] text-right">
                  <thead><tr className="text-slate-500 border-b border-slate-100">
                    {['التاريخ والوقت', 'المصدر', 'المكان', 'الجهاز', 'الشبكة', 'البقاء', 'الصفحات', 'التصنيف'].map(h => <th key={h} className="py-1 px-1.5 font-semibold whitespace-nowrap">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {data.recent.map((r, i) => (
                      <tr key={`${r.started_at}-${i}`} className="border-b border-slate-50" data-testid="traffic-recent-row">
                        <td className="py-1 px-1.5 whitespace-nowrap">{riyadh(r.started_at, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap">{sourceLabel(r.source)}{r.is_paid ? ' (مدفوع)' : ''}{r.campaign ? ` · ${r.campaign}` : ''}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap">{[r.city, r.region].filter(Boolean).join('، ') || countryLabel(r.country) || 'غير معروف'}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap">{DEVICES[r.device] || r.device}{r.os ? ` · ${r.os}` : ''}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap">{NETWORKS[r.network || 'unknown']}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap">{r.seconds} ث</td>
                        <td className="py-1 px-1.5">{r.pages}</td>
                        <td className="py-1 px-1.5 whitespace-nowrap"><span className={`rounded-pill px-2 py-0.5 text-[11px] ${CLASS_STYLE[r.quality] || ''}`}>{CLASS_LABEL[r.quality] || r.quality}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <p className="text-[11.5px] text-slate-500 m-0">
            لا يُحفظ عنوان الـIP؛ يُقرأ مكان الزائر منه على الخادم ثم يُترك. المدينة تقريبية خاصة على شبكات الجوال (كثير منها يخرج من الرياض أو جدة)، والدولة أدق.
            {' '}<a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="text-brand-700">IP Geolocation by DB-IP</a> (CC BY 4.0).
          </p>
        </>
      )}
    </div>
  );
}
