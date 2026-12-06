import { useCallback, useEffect, useState } from 'react';
import { listProfessionSuggestions, approveProfessionSuggestion, rejectProfessionSuggestion } from '../../services/adminService';
import { apiError } from '../../services/api';
import AdminButton from './AdminButton';
import { formatDate } from '../../utils/formatters';

// AYK-547: the professions members wrote under «لم أجد المهنة المناسبة لي», waiting for the administration. Approving
// creates the profession (the administration writes its Arabic name; every other language is made from it) and tells
// the people in their language; refusing tells them too. Arabic only, as the whole administration.
export default function ProfessionSuggestionsPanel({ onApproved, focus = false }) {
  const [rows, setRows] = useState(null);
  const [names, setNames] = useState({});
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState({ text: '', ok: false });

  const load = useCallback(() => listProfessionSuggestions('pending')
    .then(res => { setRows(res.data || []); setNames(previous => ({ ...Object.fromEntries((res.data || []).map(r => [r.id, r.name])), ...previous })); })
    .catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const decide = async (row, action) => {
    setBusy(row.id); setMessage({ text: '', ok: false });
    try {
      if (action === 'approve') { await approveProfessionSuggestion(row.id, (names[row.id] || row.name).trim()); setMessage({ text: `أُضيفت المهنة «${names[row.id] || row.name}» وأُبلغ أصحابها`, ok: true }); onApproved?.(); }
      else { await rejectProfessionSuggestion(row.id, ''); setMessage({ text: 'تم الرفض وأُبلغ أصحاب الاقتراح', ok: true }); }
      await load();
    } catch (error) { setMessage({ text: error?.response?.data?.message || apiError(error), ok: false }); }
    finally { setBusy(null); }
  };

  if (rows === null || (rows.length === 0 && !focus && !message.text)) return null;
  return (
    <section className="bg-white rounded-card border border-amber-200 p-3 space-y-2" data-testid="profession-suggestions" aria-label="مهن تنتظر الموافقة">
      <h2 className="text-[15px] font-extrabold text-slate-800 m-0">🆕 مهن تنتظر الموافقة ({rows.length})</h2>
      {message.text && <div role="status" className={`text-[13px] ${message.ok ? 'text-emerald-700' : 'text-rose-700'}`} data-testid="profession-suggestions-message">{message.text}</div>}
      {rows.length === 0 ? <div className="text-[13px] text-slate-500">لا مهن تنتظر الموافقة.</div> : (
        <ul className="divide-y divide-slate-100 m-0 p-0 list-none">
          {rows.map(row => (
            <li key={row.id} className="py-2.5 space-y-1.5" data-testid="profession-suggestion">
              <div className="flex items-center gap-2 flex-wrap text-[12.5px] text-slate-600">
                <b className="text-[14px] text-slate-900">«{row.name}»</b>
                <span>من: {row.user_name || 'زائر'}{Number(row.people) > 1 ? ` و${Number(row.people) - 1} آخرين` : ''}</span>
                <span className="text-slate-400">{formatDate(row.created_at, true)}</span>
              </div>
              <div className="flex gap-2 flex-wrap items-center">
                <input type="text" className="input flex-1 min-w-[180px]" maxLength={60} value={names[row.id] ?? row.name}
                  onChange={event => setNames(previous => ({ ...previous, [row.id]: event.target.value }))}
                  aria-label="اسم المهنة بالعربية" data-testid="profession-suggestion-name" />
                <AdminButton variant="success" size="sm" loading={busy === row.id} disabled={busy === row.id} testId="profession-suggestion-approve" onClick={() => decide(row, 'approve')}>✓ موافقة وإضافة</AdminButton>
                <AdminButton variant="danger" size="sm" disabled={busy === row.id} testId="profession-suggestion-reject" onClick={() => decide(row, 'reject')}>رفض</AdminButton>
              </div>
              <p className="text-[11.5px] text-slate-500 m-0">اكتب اسم المهنة بالعربية قبل الموافقة، وتُترجم تلقائيًا لباقي اللغات.</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
