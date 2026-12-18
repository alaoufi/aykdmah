import { useCallback, useEffect, useState } from 'react';
import api, { apiError } from '../../services/api';
import AdminButton from './AdminButton';
import { readImage, fitImage } from '../../utils/adImageSize';
import { askConfirm } from '../common/AppDialog';

// AYK-568 (the owner: «نعم» to re-compressing the saved profile photos): the photos uploaded before AYK-567 are kept
// at full size; this browser draws each one at 400×400 and sends the smaller copy. The old file is not deleted.
// The administration is Arabic only, so these words are written here and not in the language files.
const PHOTO = { width: 400, height: 400 };
const kb = bytes => `${Math.round(Number(bytes || 0) / 1024).toLocaleString('ar')} ك.ب`;

async function smallerCopy(url) {
  const response = await fetch(url, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('lsm_admin_token') || ''}` } });
  if (!response.ok) throw new Error(`تعذّر تنزيل الصورة (${response.status})`);
  const blob = await response.blob();
  const file = new File([blob], 'photo', { type: blob.type || 'image/jpeg' });
  const read = await readImage(file);
  try { return await fitImage(read.img, PHOTO, 'center', 'photo.jpg'); } finally { URL.revokeObjectURL(read.url); }
}

export default function AvatarShrinkPanel() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // { done, failed, total, saved, notes }
  const load = useCallback(() => api.get('/admin/avatars/large').then(res => setList(res.data.data)).catch(e => setError(apiError(e))), []);
  useEffect(() => { load(); }, [load]);

  const run = async () => {
    const rows = list?.rows || [];
    if (!rows.length) return;
    if (!(await askConfirm({ message: `ضغط ${rows.length.toLocaleString('ar')} صورة شخصية إلى 400×400. الصورة القديمة تبقى محفوظة ولا تُحذف. المتابعة؟` }))) return;
    setBusy(true); setError('');
    const state = { done: 0, failed: 0, total: rows.length, saved: 0, notes: [] };
    setProgress({ ...state });
    for (const row of rows) {
      try {
        const copy = await smallerCopy(row.avatar);
        if (!copy || copy.size >= Number(row.size)) throw new Error('النسخة ليست أصغر');
        const form = new FormData();
        form.append('file', copy);
        form.append('expected', row.avatar);
        await api.post(`/admin/avatars/${row.user_id}`, form, { headers: { 'Content-Type': 'multipart/form-data' }, quiet: true });
        state.done += 1; state.saved += Number(row.size) - copy.size;
      } catch (e) {
        state.failed += 1;
        state.notes.push(`${row.full_name || `#${row.user_id}`}: ${e?.response ? apiError(e) : e.message}`);
      }
      setProgress({ ...state, notes: [...state.notes] });
    }
    setBusy(false);
    load();
  };

  return (
    <section className="bg-white rounded-card border border-slate-100 p-3 space-y-2" data-testid="avatar-shrink">
      <h2 className="text-[14px] font-extrabold text-slate-800 m-0">🖼️ ضغط الصور الشخصية الكبيرة</h2>
      <p className="m-0 text-[12.5px] text-slate-600">الصور التي رُفعت قبل التحديث محفوظة بحجمها الأصلي وتُعرض صغيرة، فتُبطئ الصفحات على الجوال. الضغط يحوّل كلًّا منها إلى 400×400 في متصفحك هذا، والصورة القديمة تبقى محفوظة.</p>
      {error && <div role="alert" className="text-rose-700 text-[13px]">{error}</div>}
      {!list && !error && <div className="text-[13px] text-slate-500">جارٍ التحميل…</div>}
      {list && (
        <div className="text-[13px]" data-testid="avatar-shrink-count" data-count={list.count}>
          {list.count ? <>الصور الأكبر من {kb(list.threshold)}: <b>{list.count.toLocaleString('ar')}</b> بمجموع <b>{kb(list.bytes)}</b></> : '✅ لا توجد صور شخصية كبيرة.'}
        </div>
      )}
      {list?.count > 0 && <AdminButton variant="primary" loading={busy} disabled={busy} testId="avatar-shrink-run" onClick={run}>ضغط الصور الآن</AdminButton>}
      {progress && (
        <div className="text-[13px] space-y-1" data-testid="avatar-shrink-progress" data-done={progress.done} data-failed={progress.failed}>
          <div>تم {progress.done.toLocaleString('ar')} من {progress.total.toLocaleString('ar')}{progress.failed ? `، وتعذّر ${progress.failed.toLocaleString('ar')}` : ''}. التوفير: {kb(progress.saved)}</div>
          {progress.notes.length > 0 && <ul className="m-0 ps-4 text-[12px] text-rose-700">{progress.notes.slice(0, 20).map(note => <li key={note}>{note}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}
