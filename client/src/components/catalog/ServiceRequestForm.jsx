import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Button from '../common/Button';
import RequestLocationFields from '../common/RequestLocationFields';
import { useAuth } from '../../hooks/useAuth';
import useRequestLocation from '../../hooks/useRequestLocation';
import { requestLocationFields, appendRequestLocation } from '../../utils/requestLocation';
import { createRequest } from '../../services/requestService';
import { apiError } from '../../services/api';
import JoinInvite from '../common/JoinInvite';
import { tx } from '../../utils/localize';
import ProblemNotice from '../common/ProblemNotice';
import { flash } from '../common/Flash';

const EMPTY = { desc: '', preferredTime: '', notes: '' };
export default function ServiceRequestForm({ service, open, onClose }) {
  const { t, i18n } = useTranslation();
  const { user, refresh } = useAuth();
  const [params] = useSearchParams();
  const locationQuery = params.toString();
  const lang = i18n.resolvedLanguage || 'ar';
  const requestLocation = useRequestLocation({ user, params, enabled: open && Boolean(user), fallbackCountryId: user?.country_id });
  const [form, setForm] = useState(EMPTY);
  const [files, setFiles] = useState([]);
  const [created, setCreated] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef(0);
  // One request form for everyone (AYK-043): a signed-in user goes to it with this
  // profession and service chosen; this window only asks guests to sign in.
  const navigate = useNavigate();
  useEffect(() => {
    if (open && user && service) {
      onClose?.();
      navigate(`/requests/new?category=${service.categoryId || ''}&service=${service.id}`);
    }
  }, [open, user?.id, service?.id]);
  useEffect(() => {
    operation.current += 1;
    setCreated(null); setForm(EMPTY); setFiles([]); setError(''); setLoading(false);
  }, [open, user?.id, service?.id]);
  useEffect(() => () => { operation.current += 1; }, []);

  const set = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const close = () => {
    if (loading) return;
    operation.current += 1;
    setCreated(null); setForm(EMPTY); setFiles([]); setError(''); onClose?.();
  };
  const locationMissing = !requestLocation.ready ? null
    : !requestLocation.city ? t('auth.simple_location_required')
      : requestLocation.districts.length > 0 && !requestLocation.district ? t('auth.simple_district_required') : null;
  const submit = async event => {
    event.preventDefault();
    if (!user || loading || !requestLocation.ready || !requestLocation.city
        || (requestLocation.districts.length > 0 && !requestLocation.district)) return;
    const current = ++operation.current;
    const locationSnapshot = requestLocationFields(requestLocation.location, requestLocation.remember);
    setLoading(true); setError('');
    try {
      const data = new FormData();
      data.append('title', tx(service.title, lang));
      data.append('description', [form.desc.trim(), form.notes.trim()].filter(Boolean).join('\n\n'));
      appendRequestLocation(data, locationSnapshot);
      // These initial service types match the seeded PostgreSQL catalog.
      if (service.categoryId) data.append('category_id', service.categoryId);
      data.append('service_id', service.id);
      if (form.preferredTime) data.append('preferred_date', form.preferredTime);
      files.forEach(file => data.append('files', file));
      const result = await createRequest(data);
      // AYK-573: the place kept in the account (chosen, or a first request) is read again and confirmed.
      if (result?.account_location_saved && current === operation.current) { await refresh(); flash(`✅ ${t('request.location_saved_to_account')}`); }
      else if (locationSnapshot.remember_location && current === operation.current) await refresh();
      if (current === operation.current) setCreated(result);
    } catch (err) { if (current === operation.current) setError(apiError(err)); }
    finally { if (current === operation.current) setLoading(false); }
  };
  if (!service) return null;
  return <Modal open={open} onClose={close} title={`${t('catalog.order_form_title')} — ${tx(service.title, lang)}`} width={560}>
    {!user ? <JoinInvite intent="request" compact from={`/services/${service.id}${locationQuery ? `?${locationQuery}` : ''}`} />
    : created ? <div className="text-center py-6"><div className="text-5xl mb-3">✅</div><p className="font-bold">{t('home.published_title')}</p><p className="text-[13px] text-fg-muted">{t('home.published_hint')}</p><Link to="/" state={{ published: created.id }} className="btn btn-primary mt-4">{t('home.published_see')}</Link></div>
    : <form onSubmit={submit}>
      {error && <ProblemNotice error={error} />}
      <RequestLocationFields control={requestLocation} prefix="catalog" disabled={loading} />
      <Input as="textarea" label={t('catalog.request_desc')} maxLength={8000} value={form.desc} onChange={event => set('desc', event.target.value)} />
      <div className="form-group"><label className="form-label" htmlFor="catalog-files">{t('catalog.upload_images')}</label><input id="catalog-files" type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={event => setFiles(Array.from(event.target.files || []).slice(0, 5))} />{files.length > 0 && <div className="text-xs text-muted mt-1">{t('request.files_count', { count: files.length })}</div>}</div>
      <Input label={t('catalog.preferred_time')} type="datetime-local" value={form.preferredTime} onChange={event => set('preferredTime', event.target.value)} />
      <Input as="textarea" label={t('catalog.notes')} maxLength={1000} value={form.notes} onChange={event => set('notes', event.target.value)} />
      <Button type="submit" block variant="primary" loading={loading} disabled={!requestLocation.ready || !!locationMissing}>{t('catalog.send_order')}</Button>
      {locationMissing && <p className="text-center text-[12px] text-fg-muted mt-1">{t('auth.complete_to_enable', { item: locationMissing })}</p>}
    </form>}
  </Modal>;
}
