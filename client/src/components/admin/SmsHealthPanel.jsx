// AYK-528 (the owner): an indicator for the link with the SMS provider, and the table of outages with their length, to hold the
// provider to account. Arabic only (the admin area). The server probes every five minutes and tells the administrators when it stops.
import { useEffect, useState } from 'react';
import { getSmsHealth, checkSmsHealth } from '../../services/integrationService';
import { apiError } from '../../services/api';

const when = (value) => (value ? new Date(value).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export function lengthOf(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return [d && `${d} يوم`, h && `${h} ساعة`, (m || (!d && !h)) && `${m} دقيقة`].filter(Boolean).join(' و');
}
const STATUS = {
  up: ['bg-success text-white', '🟢 مربوط'],
  down: ['bg-danger text-white', '🔴 غير مربوط (الخدمة متوقفة)'],
  unknown: ['bg-danger text-white', '🔴 غير مربوط (لم يُفحص بعد)'],
};
const SOURCE = { probe: 'فحص دوري', send: 'إرسال فعلي' };

export default function SmsHealthPanel() {
  const [report, setReport] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { try { setReport(await getSmsHealth(30)); } catch (e) { setNote({ bad: true, text: apiError(e) }); } };
  useEffect(() => { load(); const id = setInterval(load, 60000); return () => clearInterval(id); }, []);

  const probe = async () => {
    setBusy(true); setNote(null);
    try {
      const out = await checkSmsHealth();
      setReport(out.report);
      setNote(out.result.skipped ? { text: out.result.reason }
        : { bad: !out.result.ok, text: out.result.ok ? 'الربط سليم الآن.' : `تعذّر الوصول للمزوّد: ${out.result.error || ''}` });
    } catch (e) { setNote({ bad: true, text: apiError(e) }); } finally { setBusy(false); }
  };
  const csv = () => {
    const rows = [['البداية', 'النهاية', 'المدة (دقائق)', 'المزوّد', 'كيف رُصد', 'السبب'],
      ...report.outages.map(o => [o.started_at, o.ended_at || 'مستمر', Math.round(o.duration_seconds / 60), o.provider || '', SOURCE[o.source] || o.source, (o.error || '').replace(/[\r\n,]+/g, ' ')])];
    const blob = new Blob(['﻿' + rows.map(r => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sms-outages.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  if (!report) return <div className="card p-4" data-testid="sms-health">{note ? <span className="text-danger">{note.text}</span> : 'جارٍ التحميل…'}</div>;
  const [tone, label] = STATUS[report.status] || STATUS.unknown;
  return (
    <div className="card p-4 space-y-3" data-testid="sms-health">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-pill px-3 py-1 text-[13.5px] font-bold ${tone}`} data-testid="sms-health-status">{label}</span>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={probe} data-testid="sms-health-check">اختبار الربط الآن</button>
        {report.outages.length > 0 && <button type="button" className="btn btn-outline btn-sm" onClick={csv} data-testid="sms-health-csv">تصدير الجدول CSV</button>}
      </div>
      <div className="grid gap-2 sm:grid-cols-4 text-[13px]">
        <div><div className="text-fg-muted">آخر فحص</div><b>{when(report.last_check_at)}</b></div>
        <div><div className="text-fg-muted">آخر نجاح</div><b>{when(report.last_ok_at)}</b></div>
        <div><div className="text-fg-muted">انقطاعات آخر 30 يومًا</div><b data-testid="sms-health-count">{report.outage_count}</b></div>
        <div><div className="text-fg-muted">التوفر ({lengthOf(report.down_seconds)} توقف)</div><b data-testid="sms-health-avail">{report.availability_percent}%</b></div>
      </div>
      {report.status === 'down' && report.last_error && <div className="text-[13px] text-danger">آخر خطأ: {report.last_error}</div>}
      {note && <div role="status" className={`text-[13px] ${note.bad ? 'text-danger' : 'text-success'}`}>{note.text}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]" data-testid="sms-outages">
          <thead><tr className="text-start text-fg-muted"><th className="text-start p-1.5">بداية الانقطاع</th><th className="text-start p-1.5">نهايته</th><th className="text-start p-1.5">المدة</th><th className="text-start p-1.5">المزوّد</th><th className="text-start p-1.5">كيف رُصد</th><th className="text-start p-1.5">السبب</th></tr></thead>
          <tbody>
            {report.outages.length === 0 && <tr><td colSpan={6} className="p-2 text-fg-muted">لا انقطاعات مسجّلة في آخر 30 يومًا.</td></tr>}
            {report.outages.map(o => (
              <tr key={o.id} className="border-t border-border">
                <td className="p-1.5">{when(o.started_at)}</td>
                <td className="p-1.5">{o.ongoing ? <b className="text-danger">مستمر</b> : when(o.ended_at)}</td>
                <td className="p-1.5 font-semibold">{lengthOf(o.duration_seconds)}</td>
                <td className="p-1.5" dir="ltr">{o.provider || '—'}</td>
                <td className="p-1.5">{SOURCE[o.source] || o.source}</td>
                <td className="p-1.5 break-words">{o.error || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-fg-muted m-0">يُفحص الربط كل 5 دقائق دون صرف رسائل (رصيد تقنيات يُقرأ مباشرة، وغيره بالوصول لعنوان المزوّد). فشلان متتاليان يعنيان انقطاعًا ويصل التنبيه لمن لهم صلاحية «التكاملات»، وأول نجاح بعده يغلقه.</p>
    </div>
  );
}
