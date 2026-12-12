import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { suggestProfession } from '../../services/serviceService';
import { apiError } from '../../services/api';

// AYK-547 (the owner: «لم أجد المهنة المناسبة لي… يفتح حقل إضافة مهنة وتنتظر موافقة الإدارة»). The last choice of every
// profession list: it opens a field where the person writes their profession; it waits for the administration, which
// answers with a notification. `onExists(categoryId)` is called when the profession is already in the list.
export function SuggestProfessionForm({ onClose, onExists, onSent }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [state, setState] = useState({ busy: false, message: '', ok: false });

  const send = async event => {
    event?.preventDefault?.();
    if (state.busy || state.ok) return;
    setState({ busy: true, message: '', ok: false });
    try {
      const result = await suggestProfession(name);
      setState({ busy: false, message: result?.message || '', ok: true });
      onSent?.(name);
    } catch (error) {
      const body = error?.response?.data;
      setState({ busy: false, message: body?.message || apiError(error), ok: false });
      if (error?.response?.status === 409 && body?.data?.category_id) onExists?.(body.data.category_id);
    }
  };

  return (
    <div className="mt-2 rounded-card border border-border bg-surface-alt p-3 space-y-2" data-testid="profession-suggest" role="group" aria-label={t('profession_suggest.title')}>
      <div className="text-[13.5px] font-bold text-fg">{t('profession_suggest.title')}</div>
      {!state.ok && (
        // Not a <form>: it sits inside the request form, and a nested form would send that one (AYK-547).
        <div className="flex flex-wrap gap-2">
          <input type="text" className="input flex-1 min-w-[180px]" maxLength={60} value={name} autoFocus
            onChange={event => { setName(event.target.value); if (state.message) setState(s => ({ ...s, message: '' })); }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); send(); } }}
            placeholder={t('profession_suggest.placeholder')} aria-label={t('profession_suggest.placeholder')} data-testid="profession-suggest-name" />
          <button type="button" onClick={send} className="btn btn-primary btn-sm" disabled={state.busy || name.trim().length < 2} data-testid="profession-suggest-send">
            {t('profession_suggest.send')}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onClose} data-testid="profession-suggest-cancel">{t('common.cancel')}</button>
        </div>
      )}
      {!state.ok && <p className="text-[12px] text-fg-muted m-0">{t('profession_suggest.hint')}</p>}
      {state.message && (
        <p role={state.ok ? 'status' : 'alert'} className={`text-[13px] m-0 ${state.ok ? 'text-success' : 'text-danger'}`} data-testid="profession-suggest-message">{state.message}</p>
      )}
      {state.ok && <button type="button" className="btn btn-outline btn-sm" onClick={onClose} data-testid="profession-suggest-close">{t('common.close')}</button>}
    </div>
  );
}

// Under a provider's professions list (AYK-556, the owner: «تحت قائمة المهن: إضافة مهنة غير مدرجة»): one full-width choice below the list.
// `onSent(name)` tells the page what was sent; `onExists(categoryId)` selects the profession when it is already in the list.
export default function SuggestProfession({ disabled = false, onSent, onExists }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2" data-testid="profession-suggest-block">
      <button type="button" disabled={disabled} aria-expanded={open} onClick={() => setOpen(value => !value)} data-testid="profession-suggest-open"
        className="w-full inline-flex items-center justify-center rounded-card border border-dashed border-primary text-primary px-3 py-2 text-[13.5px] font-semibold">
        ➕ {t('profession_suggest.not_found')}
      </button>
      {open && <SuggestProfessionForm onClose={() => setOpen(false)} onSent={onSent} onExists={id => { setOpen(false); onExists?.(id); }} />}
    </div>
  );
}
