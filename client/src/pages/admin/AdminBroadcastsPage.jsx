// AYK-530 (the owner): messages from the administration to providers: one provider found by phone, a whole profession, or everyone.
// Written in Arabic here; each recipient reads it in their own language. Fields: title, text, are replies allowed; the report shows who
// received it, who read it and how they rated it. The admin area is Arabic only, so these words are not in the locale files.
import { useEffect, useState } from 'react';
import { findBroadcastProviders, previewBroadcast, sendBroadcast, listBroadcasts, getBroadcast } from '../../services/integrationService';
import { listCategoriesAdmin, adminListRegions } from '../../services/adminService';
import { apiError } from '../../services/api';
import { askConfirm } from '../../components/common/AppDialog';
import AdminPageHeader from '../../components/admin/AdminPageHeader';

const AUDIENCES = [['users', 'مقدم خدمة محدد (بالرقم)'], ['filter', 'حسب المهنة والمنطقة'], ['all', 'جميع مقدمي الخدمة']];
const LANG_NAMES = { ar: 'العربية', en: 'English', ur: 'اردو', bn: 'বাংলা', hi: 'हिन्दी', ml: 'മലയാളം', fil: 'Filipino', id: 'Indonesia', ne: 'नेपाली', am: 'አማርኛ', tr: 'Türkçe' };
const when = value => (value ? new Date(value).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const stars = value => (value ? '★'.repeat(value) + '☆'.repeat(5 - value) : '—');

export default function AdminBroadcastsPage() {
  const [form, setForm] = useState({ audience: 'users', category_id: '', region_id: '', title: '', body: '', replies_allowed: false });
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [categories, setCategories] = useState([]);
  const [regions, setRegions] = useState([]);
  const [count, setCount] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);

  const loadList = async () => { try { setRows(await listBroadcasts()); } catch (e) { setNote({ bad: true, text: apiError(e) }); } };
  useEffect(() => { loadList(); adminListRegions().then(r => setRegions(Array.isArray(r) ? r : r?.items || [])).catch(() => {}); listCategoriesAdmin().then(c => setCategories(Array.isArray(c) ? c : c?.items || [])).catch(() => {}); }, []);
  const payload = () => ({ audience: form.audience, category_id: form.category_id || undefined, region_id: form.region_id || undefined, user_ids: picked.map(p => p.id) });
  useEffect(() => {
    let live = true; setCount(null);
    const ready = form.audience === 'all' || (form.audience === 'filter' && (form.category_id || form.region_id)) || (form.audience === 'users' && picked.length);
    if (!ready) return undefined;
    previewBroadcast(payload()).then(r => { if (live) setCount(r.count); }).catch(() => {});
    return () => { live = false; };
  }, [form.audience, form.category_id, form.region_id, picked]); // eslint-disable-line react-hooks/exhaustive-deps

  const search = async () => { try { setFound(await findBroadcastProviders(q)); } catch (e) { setNote({ bad: true, text: apiError(e) }); } };
  const set = key => e => setForm(f => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const add = p => { if (!picked.some(x => x.id === p.id)) setPicked(list => [...list, p]); };

  const onSend = async () => {
    const who = form.audience === 'all' ? 'جميع مقدمي الخدمة' : form.audience === 'filter' ? 'مقدمي المهنة والمنطقة المختارتين' : 'المحددين';
    if (!await askConfirm({ title: 'إرسال الرسالة', message: `ستصل الرسالة إلى ${count ?? '؟'} مقدم خدمة (${who}) وتُرسل فورًا ولا تُسحب. متابعة؟`, tone: 'warning' })) return;
    setBusy(true); setNote(null);
    try {
      const out = await sendBroadcast({ ...payload(), title: form.title, body: form.body, replies_allowed: form.replies_allowed });
      setNote({ text: out.message || 'أُرسلت الرسالة' });
      setForm(f => ({ ...f, title: '', body: '' })); setPicked([]); setFound([]); setQ('');
      loadList();
    } catch (e) { setNote({ bad: true, text: apiError(e) }); } finally { setBusy(false); }
  };
  const show = async id => { try { setOpen(await getBroadcast(id)); } catch (e) { setNote({ bad: true, text: apiError(e) }); } };
  const canSend = form.title.trim() && form.body.trim() && (count ?? 0) > 0 && !busy;

  return (
    <div className="space-y-5" data-testid="broadcasts-page">
      <AdminPageHeader title="مراسلة مقدمي الخدمة" count={rows.length} />
      <div className="card p-4 space-y-4" data-testid="broadcast-form">
        <p className="text-[13px] text-fg-muted m-0">اكتب بالعربية، وتصل الرسالة كل مقدم خدمة بلغته. يجدها في «رسائلي» ويصله تنبيه.</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="الجهة">
          {AUDIENCES.map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={form.audience === value} onClick={() => setForm(f => ({ ...f, audience: value }))} data-testid={`aud-${value}`}
              className={`px-3 py-1.5 rounded-pill border text-[13px] font-semibold ${form.audience === value ? 'bg-primary text-primary-fg border-primary' : 'bg-surface border-border'}`}>{label}</button>
          ))}
        </div>
        {form.audience === 'users' && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <input className="input flex-1" dir="ltr" inputMode="tel" placeholder="ابحث برقم الجوال (05xxxxxxxx) أو الاسم" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} data-testid="bc-search" />
              <button type="button" className="btn btn-outline" onClick={search} data-testid="bc-search-btn">بحث</button>
            </div>
            {found.map(p => (
              <button key={p.id} type="button" onClick={() => add(p)} className="block w-full text-start px-3 py-2 rounded-card border border-border hover:bg-surface-alt text-[13px]" data-testid="bc-found">
                {p.full_name} <span dir="ltr" className="text-fg-muted">{p.phone}</span> <span className="text-fg-muted">({LANG_NAMES[p.ui_lang] || 'العربية'})</span> ＋
              </button>
            ))}
            {picked.length > 0 && <div className="flex flex-wrap gap-2" data-testid="bc-picked">{picked.map(p => (
              <span key={p.id} className="px-2.5 py-1 rounded-pill bg-primary-soft text-primary text-[12.5px] font-semibold">{p.full_name}
                <button type="button" className="ms-1.5" aria-label="إزالة" onClick={() => setPicked(list => list.filter(x => x.id !== p.id))}>✕</button></span>))}</div>}
          </div>
        )}
        {form.audience === 'filter' && (
          <div className="grid gap-2 sm:grid-cols-2">
            <select className="select" value={form.category_id} onChange={set('category_id')} data-testid="bc-category" aria-label="المهنة">
              <option value="">كل المهن</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </select>
            <select className="select" value={form.region_id} onChange={set('region_id')} data-testid="bc-region" aria-label="المنطقة">
              <option value="">كل المناطق</option>
              {regions.map(r => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
            </select>
            <p className="sm:col-span-2 text-[12px] text-fg-muted m-0">اختر مهنة أو منطقة أو الاثنتين معًا (مثل: سباكون في منطقة الرياض).</p>
          </div>
        )}
        <label className="block text-[13px] font-semibold">عنوان الرسالة
          <input className="input mt-1" maxLength={200} value={form.title} onChange={set('title')} data-testid="bc-title" />
        </label>
        <label className="block text-[13px] font-semibold">نص الرسالة
          <textarea className="textarea mt-1" rows={5} maxLength={4000} value={form.body} onChange={set('body')} data-testid="bc-body" />
        </label>
        <label className="flex items-center gap-2 text-[13px] font-semibold"><input type="checkbox" checked={form.replies_allowed} onChange={set('replies_allowed')} data-testid="bc-replies" /> السماح بالردود (يرد مقدم الخدمة وتصلك في «رسائل المستخدمين»)</label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" disabled={!canSend} onClick={onSend} data-testid="bc-send">إرسال</button>
          <span className="text-[13px] text-fg-muted" data-testid="bc-count">{count == null ? 'اختر الجهة لمعرفة عدد المستلمين' : `سيصل إلى ${count} مقدم خدمة`}</span>
        </div>
        {note && <div role="status" className={`text-[13.5px] ${note.bad ? 'text-danger' : 'text-success'}`} data-testid="bc-note">{note.text}</div>}
      </div>

      <div className="card p-4" data-testid="broadcast-list">
        <h3 className="mt-0 text-[15px]">الرسائل المرسلة</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-fg-muted"><th className="text-start p-1.5">التاريخ</th><th className="text-start p-1.5">العنوان</th><th className="text-start p-1.5">الجهة</th><th className="text-start p-1.5">المستلمون</th><th className="text-start p-1.5">قرؤوها</th><th className="text-start p-1.5">التقييم</th><th className="text-start p-1.5">الردود</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7} className="p-2 text-fg-muted">لم تُرسل رسائل بعد.</td></tr>}
              {rows.map(r => (
                <tr key={r.id} className="border-t border-border cursor-pointer hover:bg-surface-alt" onClick={() => show(r.id)} data-testid="bc-row">
                  <td className="p-1.5">{when(r.created_at)}</td><td className="p-1.5 font-semibold">{r.title}</td>
                  <td className="p-1.5">{r.audience === 'all' ? 'الجميع' : (r.audience === 'category' || r.audience === 'filter') ? [r.category_name && `مهنة: ${r.category_name}`, r.region_name && `منطقة: ${r.region_name}`].filter(Boolean).join(' · ') : 'أفراد'}</td>
                  <td className="p-1.5">{r.recipients_count}</td><td className="p-1.5">{r.read_count}</td>
                  <td className="p-1.5">{r.rating_count > 0 ? `${r.rating_avg} (${r.rating_count})` : '—'}</td>
                  <td className="p-1.5">{Number(r.replies_allowed) ? r.replies_count : 'مغلقة'}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="card p-4 space-y-2" data-testid="broadcast-detail">
          <div className="flex items-center justify-between"><h3 className="m-0 text-[15px]">{open.title}</h3><button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(null)}>إغلاق</button></div>
          <p className="whitespace-pre-wrap text-[13.5px] m-0">{open.body}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="text-fg-muted"><th className="text-start p-1.5">المستلم</th><th className="text-start p-1.5">الجوال</th><th className="text-start p-1.5">اللغة</th><th className="text-start p-1.5">قرأها</th><th className="text-start p-1.5">التقييم</th><th className="text-start p-1.5">الردود</th></tr></thead>
              <tbody>{open.recipients.map(r => (
                <tr key={r.user_id} className="border-t border-border">
                  <td className="p-1.5 font-semibold">{r.full_name}</td><td className="p-1.5" dir="ltr">{r.phone}</td><td className="p-1.5">{LANG_NAMES[r.lang] || r.lang}</td>
                  <td className="p-1.5">{r.read_at ? when(r.read_at) : 'لم يقرأها'}</td><td className="p-1.5 text-amber-500">{stars(r.rating)}</td>
                  <td className="p-1.5">{Number(r.replies) > 0 ? <a href={`/admin/support/${r.ticket_id}`} className="text-primary font-semibold">{r.replies} ←</a> : '—'}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
