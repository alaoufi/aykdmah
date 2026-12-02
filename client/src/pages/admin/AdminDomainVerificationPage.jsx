// AYK-532 (the owner): «إثبات ملكية النطاق» for the Saudi Business Center, set here with no code change. The administrator pastes the
// tag, the DNS-record form or the bare token; the server takes the token out, checks it, and writes the tag into the <head> of the pages
// it sends (the platform's crawler runs no JavaScript). Arabic only (the admin area).
import { useEffect, useState } from 'react';
import { getDomainVerification, saveDomainVerification } from '../../services/integrationService';
import { apiError } from '../../services/api';
import AdminPageHeader from '../../components/admin/AdminPageHeader';

const INVALID = 'الرمز غير صالح: الصق الرمز أو الوسم كما يظهر في منصة المركز السعودي للأعمال';
const TOKEN = /^[A-Za-z0-9._:-]{8,200}$/;
// The same reading the server does, to show the preview before saving. The server decides in the end.
export function readToken(input) {
  const raw = String(input || '').trim();
  if (!raw) return { token: '' };
  let candidate = raw;
  if (raw.startsWith('<')) {
    const tag = raw.match(/^<meta\s+([^<>]*?)\s*\/?>$/i);
    if (!tag) return { error: INVALID };
    const pair = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    const attrs = {};
    for (const m of tag[1].matchAll(pair)) attrs[m[1].toLowerCase()] = m[2] ?? m[3];
    if (tag[1].replace(pair, '').trim() !== '' || String(attrs.name || '').toLowerCase() !== 'domain-verification' || !attrs.content) return { error: INVALID };
    candidate = attrs.content;
  } else if (/^domain-verification\s*=/i.test(raw)) candidate = raw.replace(/^domain-verification\s*=\s*/i, '').replace(/^"(.*)"$/, '$1');
  candidate = candidate.trim();
  return TOKEN.test(candidate) ? { token: candidate } : { error: INVALID };
}

export default function AdminDomainVerificationPage() {
  const [saved, setSaved] = useState(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { try { const d = await getDomainVerification(); setSaved(d); setText(d.token || ''); } catch (e) { setNote({ bad: true, text: apiError(e) }); } };
  useEffect(() => { load(); }, []);

  const read = readToken(text);
  const onSave = async () => {
    setBusy(true); setNote(null);
    try {
      const out = await saveDomainVerification(text);
      setSaved(out.data); setText(out.data.token || '');
      setNote({ text: out.data.token ? 'حُفظ الرمز. يظهر الوسم في الصفحة الرئيسية خلال ثوانٍ.' : 'حُذف الرمز.' });
    } catch (e) { setNote({ bad: true, text: apiError(e) }); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" data-testid="domain-page">
      <AdminPageHeader title="إثبات ملكية النطاق" />
      <div className="card p-4 space-y-3">
        <div className={`rounded-card px-3 py-2 text-[13.5px] font-semibold ${saved?.token ? 'bg-success-soft text-success' : 'bg-info-soft text-info'}`} data-testid="domain-status">
          {saved == null ? 'جارٍ التحميل…' : saved.token ? `الرمز مفعّل ويظهر في رأس الصفحة (ينتهي بـ ${saved.token.slice(-4)})` : 'لا يوجد رمز محفوظ من اللوحة.'}
        </div>
        <label className="block text-[13px] font-semibold">الصق الرمز أو الوسم كما يظهر في منصة المركز السعودي للأعمال
          <textarea className="textarea mt-1" dir="ltr" rows={3} value={text} onChange={e => setText(e.target.value)} placeholder='<meta name="domain-verification" content="…">' data-testid="domain-input" />
        </label>
        <p className="text-[12px] text-fg-muted m-0">تقبل ثلاث صيغ: الوسم كاملًا، أو صيغة سجل DNS <span dir="ltr">domain-verification=…</span>، أو الرمز وحده. اتركها فارغة ثم احفظ لحذف الوسم.</p>
        <div data-testid="domain-preview" className="rounded-card border border-border bg-surface-alt px-3 py-2 text-[12.5px]" dir="ltr">
          {read.error ? <span className="text-danger" dir="rtl">{read.error}</span>
            : read.token ? <code>{`<meta name="domain-verification" content="${read.token}">`}</code>
              : <span className="text-fg-muted" dir="rtl">معاينة الوسم تظهر هنا.</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={busy || Boolean(read.error)} onClick={onSave} data-testid="domain-save">{text.trim() ? 'حفظ' : 'حذف الوسم'}</button>
          <a className="btn btn-outline no-underline" href="/" target="_blank" rel="noreferrer" data-testid="domain-open">فتح الصفحة الرئيسية</a>
        </div>
        {note && <div role="status" className={`text-[13.5px] ${note.bad ? 'text-danger' : 'text-success'}`} data-testid="domain-note">{note.text}</div>}
        <p className="text-[12px] text-fg-muted m-0">للتأكد: افتح الصفحة الرئيسية ثم اضغط <span dir="ltr">Ctrl+U</span> (أو «عرض مصدر الصفحة») وابحث عن <span dir="ltr">domain-verification</span>، ثم اضغط «تحقق» في منصة المركز السعودي للأعمال. لا تحذف الرمز بعد النجاح، فالمنصة قد تعيد الفحص.</p>
        {saved?.fixed?.length > 0 && <p className="text-[12px] text-fg-muted m-0">رموز ثابتة في الكود تظهر دائمًا مع هذا الرمز: {saved.fixed.length}.</p>}
      </div>
    </div>
  );
}
