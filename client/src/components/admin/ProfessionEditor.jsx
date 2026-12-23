import { useState } from 'react';
import ProfessionsPicker from '../common/ProfessionsPicker';
import AdminButton from './AdminButton';
import { useAdminConfirmation } from './confirmAdminChange';
import { setUserProfessions } from '../../services/adminService';
import { apiError } from '../../services/api';
import { useTranslation } from 'react-i18next';

// AYK-555 (the owner: «في الإدارة المستخدمين تعديل المهنة لمقدم الخدمة»): the administration chooses the professions and the services of a
// provider, with the same list the provider uses. Arabic only, as the whole administration.
const serviceIdsOf = data => (data?.provider?.professions || []).flatMap(p => (p.services || []).map(s => Number(s.id))).filter(Boolean);

export default function ProfessionEditor({ userId, data, onSaved }) {
  const { t } = useTranslation();
  const confirmAdminChange = useAdminConfirmation();
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const begin = () => { setIds(serviceIdsOf(data)); setError(''); setOpen(true); };
  const save = async () => {
    if (!ids.length || saving) return;
    if (!(await confirmAdminChange(t, 'تغيير مهنة وخدمات هذا الحساب'))) return;
    setSaving(true); setError('');
    try {
      const saved = await setUserProfessions(userId, ids);
      onSaved?.({ ...data, provider: { ...(data?.provider || {}), professions: saved.professions, suggestions: saved.suggestions } });
      setOpen(false);
    } catch (err) { setError(apiError(err)); } finally { setSaving(false); }
  };

  if (!open) return <AdminButton type="button" variant="secondary" onClick={begin} testId="profession-edit-open">✏️ تعديل المهنة والخدمات</AdminButton>;
  return (
    <div className="rounded-card border-2 border-primary/40 p-2.5 space-y-2" data-testid="profession-editor">
      <div className="text-[12px] text-slate-600">اختر مهنة واحدة أو أكثر، ثم الخدمات التي يقدّمها. يُستبدل ما كان بما تختاره الآن.</div>
      <ProfessionsPicker serviceIds={ids} onChange={setIds} disabled={saving} hideSuggest />
      {error && <div role="alert" className="px-3 py-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[13px]">{error}</div>}
      <div className="flex gap-2">
        <AdminButton type="button" variant="primary" onClick={save} disabled={!ids.length || saving} testId="profession-edit-save">💾 حفظ المهنة</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={() => setOpen(false)} disabled={saving} testId="profession-edit-cancel">إلغاء</AdminButton>
      </div>
    </div>
  );
}
