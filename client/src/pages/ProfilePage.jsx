import { Link } from 'react-router-dom';
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { updateProfile, changePassword, updateProviderProfile, me } from '../services/authService';
import { listCountries, reverseGeocode } from '../services/serviceService';
import useLocationOptions from '../hooks/useLocationOptions';
import { useLocation } from 'react-router-dom';
import Input from '../components/common/Input';
import PasswordInput from '../components/common/PasswordInput';
import Button from '../components/common/Button';
import Avatar from '../components/common/Avatar';
import LocationPickerMap from '../components/common/LocationPickerMap';
import ServiceVenuePicker from '../components/common/ServiceVenuePicker';
import ProfessionsPicker from '../components/common/ProfessionsPicker';
import CoverageDistrictsPicker from '../components/common/CoverageDistrictsPicker';
import { apiError } from '../services/api';
import { localizedName } from '../utils/localize';
import AvailabilityEditor from '../components/provider/AvailabilityEditor';
import AccountTypeSection from '../components/profile/AccountTypeSection';
import CallAlerts from '../components/notifications/CallAlerts';
import DevicePermissions from '../components/common/DevicePermissions';
import ToneVolume from '../components/profile/ToneVolume';
import WorkPanel from '../components/provider/WorkPanel';
import MyMarket from '../components/provider/MyMarket';
import { getCurrentPosition, isValidCoordinates, geoSelection, preserveCoordinatesForAreaChange } from '../utils/geolocation.mjs';
import AdSlot from '../components/ads/AdSlot';
import AvatarPicker from '../components/profile/AvatarPicker';
import AdminPanelLink from '../components/layout/AdminPanelLink';
import InviteButton from '../components/common/InviteButton';
import ProblemNotice from '../components/common/ProblemNotice';
import ContactPrivacy from '../components/profile/ContactPrivacy';
import { showAlert } from '../components/common/AppDialog';
import { flash } from '../components/common/Flash';
import useLeaveGuard from '../hooks/useLeaveGuard';


const LOCATION_LEVELS = ['country_id', 'region_id', 'governorate_id', 'city_id', 'district_id'];
const formFromUser = (user) => ({
  full_name: user?.full_name || '', phone: user?.phone || '', address: user?.address || '',
  ...Object.fromEntries(LOCATION_LEVELS.map(key => [key, user?.[key] ?? ''])),
  latitude: user?.latitude == null ? null : Number(user.latitude),
  longitude: user?.longitude == null ? null : Number(user.longitude),
});

const PASSWORD_CHANGED_KEY = 'ayk_password_changed';

export default function ProfilePage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage || 'ar';
  const { user, refresh } = useAuth();
  const [form, setForm] = useState(() => formFromUser(user));
  // Links such as "Edit your area" (/profile#my-area) open on that section,
  // also when the profile page is already open.
  const { hash } = useLocation();
  useEffect(() => {
    const id = hash.slice(1);
    if (!id) return undefined;
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    return () => clearTimeout(timer);
  }, [hash]);
  const [entryUser, setEntryUser] = useState(user);
  const [completeOnEntry, setCompleteOnEntry] = useState(false);
  const [locationEdited, setLocationEdited] = useState(false);
  const [, setPointConfirmed] = useState(() => isValidCoordinates(Number(user?.latitude), Number(user?.longitude)) && user?.latitude != null && user?.longitude != null);
  const dirty = useRef(false);
  const dirtyScalarKeys = useRef(new Set());
  // AYK-573: leaving with a location or a field changed and not saved asks first.
  useLeaveGuard(() => locationEdited || dirtyScalarKeys.current.size > 0);
  const entryCompleteResolved = useRef(false);
  const formRevision = useRef(0);
  const userId = useRef(user?.id);
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [passwordOpen, setPasswordOpen] = useState(() => Number(user?.must_change_password) === 1);
  useEffect(() => {
    try {
      if (sessionStorage.getItem(PASSWORD_CHANGED_KEY)) { sessionStorage.removeItem(PASSWORD_CHANGED_KEY); setMsg(t('profile.password_changed_here')); }
    } catch (_) { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [countries, setCountries] = useState([]);
  const [countriesLoading, setCountriesLoading] = useState(true);
  const [countriesError, setCountriesError] = useState(false);
  // Only one active country: preselect it so the choice starts at the region.
  useEffect(() => {
    if (countries.length === 1 && !form.country_id) setForm(previous => ({ ...previous, country_id: String(countries[0].id) }));
  }, [countries, form.country_id]);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMsg, setLocationMsg] = useState('');
  const [mapOpen, setMapOpen] = useState(false);
  const locationRequest = useRef(0);
  const locationController = useRef(null);
  const { rows: regions, loading: regionsLoading, error: regionsError } = useLocationOptions('regions', form.country_id);
  const { rows: governorates, loading: governoratesLoading, error: governoratesError } = useLocationOptions('governorates', form.region_id);
  const { rows: cities, loading: citiesLoading, error: citiesError } = useLocationOptions(
    'regionCities', form.region_id,
  );
  const { rows: districts, loading: districtsLoading, error: districtsError } = useLocationOptions('districts', form.city_id);
  const { rows: entryDistricts, loading: entryDistrictsLoading, error: entryDistrictsError } = useLocationOptions('districts', entryUser?.city_id);
  const hasPoint = isValidCoordinates(form.latitude, form.longitude);
  const requiresComplete = completeOnEntry || locationEdited;
  const selectedCity = cities.find(city => Number(city.id) === Number(form.city_id));
  const mapCenter = hasPoint ? { lat: form.latitude, lon: form.longitude }
    : selectedCity?.latitude != null && selectedCity?.longitude != null &&
      isValidCoordinates(Number(selectedCity.latitude), Number(selectedCity.longitude))
      ? { lat: Number(selectedCity.latitude), lon: Number(selectedCity.longitude) } : null;

  // Session refreshes may supply the same user asynchronously. Only a new
  // account or a clean form may replace what the user is currently editing.
  useEffect(() => {
    if (userId.current !== user?.id) {
      userId.current = user?.id;
      dirty.current = false;
      dirtyScalarKeys.current.clear();
      formRevision.current += 1;
      setEntryUser(user);
      entryCompleteResolved.current = false;
      setCompleteOnEntry(false);
      setLocationEdited(false);
      locationRequest.current += 1;
      locationController.current?.abort();
      setLocating(false);
    }
    if (!dirty.current) {
      const next = formFromUser(user);
      setForm(next);
      setPointConfirmed(isValidCoordinates(next.latitude, next.longitude));
    }
  }, [user]);
  useEffect(() => {
    if (!entryUser || entryUser.id !== user?.id || entryCompleteResolved.current || entryDistrictsLoading || entryDistrictsError) return;
    entryCompleteResolved.current = true;
    const initial = formFromUser(entryUser);
    setCompleteOnEntry(Boolean(initial.full_name.trim().length >= 2 &&
      /^\+?\d{8,15}$/.test(initial.phone.trim().replace(/[\s()-]/g, '')) &&
      initial.address.trim().length >= 5 && initial.city_id &&
      isValidCoordinates(initial.latitude, initial.longitude) &&
      (!entryDistricts.length || entryDistricts.some(row => Number(row.id) === Number(initial.district_id)))));
  }, [entryUser, user?.id, entryDistricts, entryDistrictsLoading, entryDistrictsError]);
  useEffect(() => {
    let current = true;
    listCountries().then(rows => { if (current) { setCountries(rows); if (!rows.length) setCountriesError(true); } })
      .catch(() => { if (current) setCountriesError(true); })
      .finally(() => { if (current) setCountriesLoading(false); });
    return () => { current = false; };
  }, []);
  useEffect(() => () => { locationRequest.current += 1; locationController.current?.abort(); }, []);

  const cancelLocation = () => {
    locationRequest.current += 1;
    locationController.current?.abort();
    setLocating(false);
  };
  const markEdited = () => { dirty.current = true; formRevision.current += 1; };
  const updateField = (key, value) => {
    markEdited();
    if (key === 'full_name' || key === 'phone') dirtyScalarKeys.current.add(key);
    if (key === 'address') {
      cancelLocation();
      setLocationEdited(true);
      setPointConfirmed(false);
    }
    setForm(previous => ({ ...previous, [key]: value }));
  };
  const changeArea = (key, value) => {
    cancelLocation();
    markEdited();
    setLocationEdited(true);
    setPointConfirmed(false);
    setLocationMsg('');
    const changes = { [key]: value,
      ...Object.fromEntries(LOCATION_LEVELS.slice(LOCATION_LEVELS.indexOf(key) + 1).map(level => [level, ''])),
    };
    if (key === 'city_id') {
      const city = cities.find(row => Number(row.id) === Number(value));
      changes.governorate_id = city?.governorate_id || '';
    }
    setForm(previous => ({
      ...previous, ...changes,
      ...(preserveCoordinatesForAreaChange(previous, changes) ? {} : { latitude: null, longitude: null }),
    }));
  };
  const applyPoint = (latitude, longitude, result) => {
    if (!isValidCoordinates(latitude, longitude)) return;
    markEdited();
    setLocationEdited(true);
    const selection = geoSelection(result);
    setForm(previous => ({
      ...previous, latitude, longitude,
      ...(previous.latitude === latitude && previous.longitude === longitude && !selection.city ? {} : {
        country_id: selection.country?.id || previous.country_id,
        region_id: selection.region?.id || '', governorate_id: selection.governorate?.id || '',
        city_id: selection.city?.id || '', district_id: selection.district?.id || '',
      }),
    }));
    // AYK-573: chosen, not saved yet: say so, so «تم» is never read as «saved».
    setLocationMsg(selection.city ? t('profile.location_captured_save') : t('auth.location_area_unknown'));
  };
  const useMyLocation = async () => {
    cancelLocation();
    const request = ++locationRequest.current;
    const controller = new AbortController();
    locationController.current = controller;
    setLocating(true); setLocationMsg('');
    setPointConfirmed(false);
    try {
      const position = await getCurrentPosition({ signal: controller.signal });
      const { latitude, longitude } = position.coords;
      if (request !== locationRequest.current || controller.signal.aborted) return;
      applyPoint(latitude, longitude, null);
      try {
        const result = await reverseGeocode({ lat: latitude, lon: longitude, signal: controller.signal });
        if (request === locationRequest.current && !controller.signal.aborted) applyPoint(latitude, longitude, result);
      } catch (_) { /* Keep the selected real coordinates even if address lookup fails. */ }
    } catch (error) {
      if (request === locationRequest.current && !controller.signal.aborted) {
        setLocationMsg(t(error.code === 1 ? 'auth.location_denied' : 'auth.location_failed'));
      }
    } finally { if (request === locationRequest.current) setLocating(false); }
  };

  // AYK-375 (the owner: «ضغطت حفظ وكأني لم أعمل شيئًا، وفوق خالص لم يكتمل الإجراء. الصحيح رسالة منبثقة:
  // تم الحفظ وتختفي، أو هناك نواقص وتذكر 1، 2، 3، تم»). Saved: a short message that goes by itself.
  // Missing: one window listing each missing thing, numbered, with «تم». The map point is optional.
  const saveProfile = async (e) => {
    e.preventDefault();
    cancelLocation();
    setErr(''); setMsg('');
    const missing = [];
    if ((locationEdited || dirtyScalarKeys.current.has('full_name')) && form.full_name.trim().length < 2) missing.push(t('auth.account_name_required'));
    if ((locationEdited || dirtyScalarKeys.current.has('phone')) && !/^\+?\d{8,15}$/.test(form.phone.trim().replace(/[\s()-]/g, ''))) missing.push(t('auth.account_phone_required'));
    if (locationEdited) {
      if (countriesLoading || regionsLoading || citiesLoading || districtsLoading) missing.push(t('common.loading'));
      else if (countriesError || regionsError || citiesError || districtsError) missing.push(t('location.options_unavailable'));
      else {
        if (!regions.some(row => Number(row.id) === Number(form.region_id))) missing.push(t('profile.missing_region'));
        if (!cities.some(row => Number(row.id) === Number(form.city_id))) missing.push(t('profile.missing_city'));
        else if (districts.length > 0 && !districts.some(row => Number(row.id) === Number(form.district_id))) missing.push(t('profile.missing_district'));
      }
    }
    if (missing.length) {
      showAlert({ title: t('profile.missing_title'), message: missing.map((item, i) => `${i + 1}. ${item}`).join('\n'), tone: 'danger', confirmText: t('dialog.done') });
      return;
    }
    // AYK-573: nothing changed: nothing is sent, and the message says the account is as it was saved.
    if (!locationEdited && !dirtyScalarKeys.current.size && !requiresComplete) {
      flash(`✅ ${t('profile.nothing_to_save')}`);
      return;
    }
    const revision = formRevision.current;
    setSaving(true);
    try {
      const saved = await updateProfile({
        ...Object.fromEntries([...dirtyScalarKeys.current].map(key => [key, form[key].trim()])),
        ...(locationEdited ? {
          ...Object.fromEntries(LOCATION_LEVELS.map(key => [key, form[key] || null])),
          address: form.address.trim() || null, latitude: hasPoint ? form.latitude : null, longitude: hasPoint ? form.longitude : null,
        } : {}),
        ...(requiresComplete ? { complete_profile: true, location_confirmed: true } : {}),
      });
      if (revision === formRevision.current) {
        setForm(formFromUser(saved));
        dirty.current = false;
        dirtyScalarKeys.current.clear();
        setLocationEdited(false);
        if (requiresComplete) setCompleteOnEntry(true);
        setPointConfirmed(isValidCoordinates(Number(saved?.latitude), Number(saved?.longitude)) && saved?.latitude != null && saved?.longitude != null);
      }
      await refresh();
    } catch (_) { /* the reasons are shown by the save message (services/api.js, AYK-376) */ }
    finally { setSaving(false); }
  };
  const savePassword = async (e) => {
    e.preventDefault(); setErr(''); setMsg('');
    try {
      await changePassword(pw);
      setPw({ current_password: '', new_password: '' });
      setPasswordOpen(false);
      // The new session reloads the account and this page; the notice waits for it (AYK-216).
      try { sessionStorage.setItem(PASSWORD_CHANGED_KEY, '1'); } catch (_) { /* private mode */ }
      setMsg(t('profile.password_changed_here'));
      await refresh();
    } catch (e2) { setErr(apiError(e2)); }
  };
  const selectLevel = (key, rows, loading, disabled, error = false) => (
    <div className="form-group" key={key}>
      <label className="form-label" htmlFor={`profile-${key}`}>{t(`location.${key.replace('_id', '')}`)}</label>
      <select id={`profile-${key}`} name={key} className="select" value={form[key]} disabled={saving || loading || disabled || rows.length === 0}
        required={locationEdited && key !== 'governorate_id' && (key !== 'district_id' || rows.length > 0)}
        onChange={e => changeArea(key, e.target.value)}>
        <option value="">{loading ? t('common.loading') : error ? t('location.options_unavailable') : key === 'district_id' && form.city_id && rows.length === 0 ? t('location.no_districts') : t('common.select')}</option>
        {rows.map(row => <option key={row.id} value={row.id}>{localizedName(row, lang)}</option>)}
      </select>
    </div>
  );

  return (
    <div className="container page" style={{ maxWidth: 720 }}>
      <h2 className="mb-3">{t('profile.title')}</h2>
      {/* AYK-465 (the owner: «أضف دعوة صديق هنا»؛ «لأهميته يكون واضح»): a full-width button in the
          site's main colour, first on the page, with the account number the invitation carries. */}
      {user?.referral_code && (
        <div className="mb-4">
          <InviteButton code={user.referral_code} below block testid="profile-invite"
            label={<span className="flex items-center justify-center gap-2"><span className="text-2xl" aria-hidden="true">🎁</span>
              <span className="text-start"><span className="block text-[17px] font-extrabold">{t('wallet.invite_friend')}</span>
                <span className="block text-[12.5px] font-semibold opacity-90">{t('wallet.invite_friend_hint', { code: user.referral_code })}</span></span></span>}
            className="w-full min-h-[60px] px-4 py-2.5 rounded-card border-0 bg-primary text-white shadow-lift cursor-pointer hover:opacity-95" />
        </div>
      )}
      <AdSlot placement="profile_top" className="mb-4" />
      {/* An account with admin rights opens the admin area from here too (AYK-202). */}
      <AdminPanelLink className="btn btn-outline w-full mb-4" />
      {msg && <div className="badge badge-success mb-3" role="status">{msg}</div>}
      {err && <ProblemNotice error={err} onClose={() => setErr('')} />}
      {/* The same one-tap permissions as at sign-up, first on the page (AYK-047). */}
      <div className="mb-4"><DevicePermissions /></div>
      <ToneVolume />
      {/* The provider's work settings and market numbers (AYK-054; they used to fill the home page). */}
      {user?.role === 'provider' && <div id="work"><WorkPanel /></div>}
      {user?.role === 'provider' && <div className="mb-4"><MyMarket /></div>}
      <div className="card mb-4" id="my-area">
        {/* Add, change or remove the photo (AYK-161). */}
        <div className="mb-3"><AvatarPicker user={user} onChanged={refresh} /></div>
        <form noValidate onSubmit={saveProfile} data-testid="profile-form">
          <fieldset disabled={saving} className="min-w-0 border-0 p-0 m-0">
          {(countriesError || regionsError || governoratesError || citiesError || districtsError) && <div role="alert" className="form-error mb-3">{t('location.options_unavailable')}</div>}
          <Input id="profile-full_name" name="full_name" label={t('auth.full_name')} required minLength={2} maxLength={150}
            autoComplete="name" value={form.full_name} onChange={e => updateField('full_name', e.target.value)} />
          <Input id="profile-phone" name="phone" label={t('auth.phone')} type="tel" required={locationEdited || dirtyScalarKeys.current.has('phone')} maxLength={30}
            autoComplete="tel" dir="ltr" value={form.phone} onChange={e => updateField('phone', e.target.value)} />
          <h3 className="mb-3">{t('auth.your_location')}</h3>
          <div className="grid grid-2">
            {countries.length !== 1 && selectLevel('country_id', countries, countriesLoading, false, countriesError)}
            {selectLevel('region_id', regions, regionsLoading, !form.country_id, regionsError)}
            {selectLevel('city_id', cities, citiesLoading, !form.region_id, citiesError)}
            {selectLevel('district_id', districts, districtsLoading, !form.city_id, districtsError)}
          </div>
          <Input id="profile-address" name="address" label={t('location.address')} as="textarea" rows={3}
            maxLength={500} autoComplete="street-address" value={form.address}
            onChange={e => updateField('address', e.target.value)} hint={t('auth.account_address_hint')} />
          <div className="flex gap-2 flex-wrap mb-3">
            <Button type="button" variant="ghost" data-testid="profile-use-location" onClick={useMyLocation} loading={locating}>{t('auth.use_my_location')}</Button>
            <Button type="button" variant="ghost" data-testid="profile-pick-location" onClick={() => { cancelLocation(); setMapOpen(true); }}>{t('location.pick_on_map')}</Button>
            {hasPoint && <Button type="button" variant="ghost" onClick={() => { cancelLocation(); markEdited(); setLocationEdited(true); setPointConfirmed(false); setForm(previous => ({ ...previous, latitude: null, longitude: null })); setLocationMsg(''); }}>{t('profile.clear_coordinates')}</Button>}
          </div>
          {hasPoint && <div className="text-sm text-muted mb-3" data-testid="profile-coordinates" dir="ltr">{form.latitude.toFixed(6)}, {form.longitude.toFixed(6)}</div>}
          {locationMsg && <div role="status" className="text-sm text-muted mb-3">{locationMsg}</div>}
          <p className="text-xs text-muted mb-3">{t('profile.saved_location_hint')}</p>
          {user?.role === 'provider' && <p className="text-xs text-muted mb-3">{t('profile.private_account_address')}</p>}
          {locationEdited && !saving && <p role="status" className="text-[13px] font-semibold text-amber-800 bg-amber-50 rounded-card px-3 py-2 mb-3" data-testid="location-unsaved">⚠️ {t('profile.location_unsaved')}</p>}
          <Button type="submit" data-testid="profile-submit" variant="primary" loading={saving} disabled={locating}>{t('common.save')}</Button>
          </fieldset>
        </form>
      </div>
      <LocationPickerMap open={mapOpen} onClose={() => setMapOpen(false)}
        initialLat={mapCenter?.lat} initialLon={mapCenter?.lon}
        initialPointSelected={hasPoint}
        onConfirm={result => { cancelLocation(); applyPoint(result.lat, result.lon, result); setPointConfirmed(true); }} />
      <ContactPrivacy />
      <CallAlerts />
      <AccountTypeSection onSaved={setMsg} onError={setErr} />
      {user?.role === 'provider' && <AvailabilityEditor onSaved={setMsg} onError={setErr} />}
      {user?.role === 'provider' && <ProviderSection onSaved={setMsg} onError={setErr} t={t} refresh={refresh} />}
      {/* The password has its own place, closed until asked for (AYK-216): its fields never stand
          between the other sections and their own save buttons. */}
      <div className="card" id="change-password" data-testid="change-password">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h3 className="m-0">🔑 {t('profile.change_password')}</h3>
          {!passwordOpen && (
            <Button type="button" variant="outline" size="sm" onClick={() => setPasswordOpen(true)} data-testid="open-change-password">
              {t('profile.change_password_open')}
            </Button>
          )}
        </div>
        {Number(user?.must_change_password) === 1 && (
          <div role="alert" className="mt-3 px-3 py-2.5 rounded-card bg-amber-50 text-amber-800 border border-amber-200 text-[13px]">
            {t('profile.must_change_password')}
          </div>
        )}
        {passwordOpen && (
          <form onSubmit={savePassword} className="mt-3" data-testid="change-password-form">
            <PasswordInput label={t('profile.current_password')} required autoComplete="current-password"
              value={pw.current_password} onChange={e => setPw({ ...pw, current_password: e.target.value })} />
            <Link to="/forgot-password" className="inline-block text-[13px] font-semibold text-primary mb-3">{t('profile.forgot_current_password')}</Link>
            <PasswordInput label={t('profile.new_password')} required minLength={4} autoComplete="new-password" adviseLength
              value={pw.new_password} onChange={e => setPw({ ...pw, new_password: e.target.value })} />
            <div className="flex gap-2">
              <Button type="submit" variant="primary">{t('profile.change_password_save')}</Button>
              {Number(user?.must_change_password) !== 1 && (
                <Button type="button" variant="ghost" onClick={() => { setPasswordOpen(false); setPw({ current_password: '', new_password: '' }); }}>{t('admin.cancel_btn')}</Button>
              )}
            </div>
          </form>
        )}
      </div>
      {/* Google Play: deleting the account from the app (AYK-116). */}
      {user?.role !== 'admin' && !user?.admin_account && <Link to="/delete-account" className="block text-center text-[13px] font-semibold text-danger mt-6 mb-2" data-testid="profile-delete-account">🗑️ {t('account_delete.title')}</Link>}
    </div>
  );
}

// ----------------------------------------------------------------------
// Provider-only section: business info + service venue (fixed | mobile | both).
// Visible only when the logged-in user has role='provider'.
// ----------------------------------------------------------------------
// Also shown in the provider's dashboard (AYK-401).
export function ProviderSection({ onSaved, onError, t, refresh }) {
  const { user } = useAuth();
  const [provider, setProvider] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pickPos, setPickPos] = useState(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const gpsController = useRef(null);

  useEffect(() => {
    let current = true;
    me().then((u) => {
      if (!current) return;
      const p = u.provider || {};
      setProvider({
        category_id: p.category_id ?? '',
        service_ids: Array.isArray(p.service_ids) ? p.service_ids : [],
        coverage: Array.isArray(p.coverage_districts) ? p.coverage_districts.map(row => Number(row.id)) : [],
        coverage_city_id: p.coverage_city_id || '',
        also_client: Number(u.user?.also_client) === 1,
        business_name: p.business_name || '',
        bio: p.bio || '',
        experience_years: p.experience_years ?? 0,
        service_radius_km: p.service_radius_km ?? 25,
        // Preserve the existing fixed-venue fallback for legacy profiles that
        // predate an explicit choice. New registrations already save mobile.
        location_mode: p.location_mode || 'fixed',
        fixed_latitude: p.fixed_latitude == null ? null : Number(p.fixed_latitude),
        fixed_longitude: p.fixed_longitude == null ? null : Number(p.fixed_longitude),
        fixed_address: p.fixed_address || '',
        show_location_on_map: Number(p.show_location_on_map) === 1,
        // The numbers shown on the page and in «دليلي» (AYK-314), off until turned on.
        show_phone: Number(p.show_phone) === 1,
        show_whatsapp: Number(p.show_whatsapp) === 1,
        whatsapp: p.whatsapp || '',
      });
      if (p.fixed_latitude != null && p.fixed_longitude != null) {
        setPickPos({ latitude: Number(p.fixed_latitude), longitude: Number(p.fixed_longitude) });
      }
    }).catch(error => { if (current) onError(apiError(error)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; gpsController.current?.abort(); };
  }, []);

  const useMyLocation = async () => {
    gpsController.current?.abort();
    const controller = new AbortController();
    gpsController.current = controller;
    setLocating(true);
    try {
      const position = await getCurrentPosition({ signal: controller.signal });
      const { latitude, longitude } = position.coords;
      if (!controller.signal.aborted) {
        setPickPos({ latitude, longitude });
        setProvider((p) => ({ ...p, fixed_latitude: latitude, fixed_longitude: longitude }));
      }
    } catch (_) {
      if (!controller.signal.aborted) onError(t('location.geolocation_failed'));
    } finally { if (!controller.signal.aborted) setLocating(false); }
  };

  const save = async (e) => {
    e.preventDefault();
    gpsController.current?.abort();
    setLocating(false);
    onError(''); onSaved('');
    setSaving(true);
    try {
      // Services may span several professions; coverage is one city's districts.
      const { coverage, coverage_city_id, category_id: _category, ...fields } = provider;
      const payload = { ...fields, show_location_on_map: provider.show_location_on_map ? 1 : 0,
        show_phone: provider.show_phone ? 1 : 0, show_whatsapp: provider.show_whatsapp ? 1 : 0,
        whatsapp: String(provider.whatsapp || '').trim() || null,
        any_category: true, also_client: provider.also_client ? 1 : 0, coverage_district_ids: coverage,
        ...(coverage_city_id ? { coverage_city_id: Number(coverage_city_id) } : {}) };
      if (pickPos && payload.location_mode !== 'mobile') {
        payload.fixed_latitude = pickPos.latitude;
        payload.fixed_longitude = pickPos.longitude;
      }
      if (payload.location_mode === 'mobile') {
        payload.fixed_latitude = null;
        payload.fixed_longitude = null;
        payload.fixed_address = '';
      }
      await updateProviderProfile(payload);
      if (payload.location_mode === 'mobile') {
        setProvider(previous => ({ ...previous, fixed_latitude: null, fixed_longitude: null, fixed_address: '' }));
        setPickPos(null);
      }
      await refresh();
      onSaved(t('profile.update_provider'));
    } catch (err) {
      onError(apiError(err));
    } finally { setSaving(false); }
  };

  if (loading) return null;
  if (!provider) return null;

  return (
    <div className="card mb-4" id="provider">
      <h3 className="mb-3">{t('provider.section_title')}</h3>
      {/* How a job is agreed, once, where the provider sets up their services (AYK-128), instead
          of under every chat. */}
      <p className="mb-3 p-2.5 rounded-card bg-surface-alt text-[13px] text-fg-muted" data-testid="provider-agree-hint">🤝 {t('chat.agreed_hint')}</p>
      <form onSubmit={save} className="space-y-3">
        {/* AYK-555 (the owner: «فصل الاسم عن المهنة»): no «اسم النشاط» box any more, it was where the profession got written inside the name;
            the name is «الاسم الكامل» at the top of the page and the profession is chosen from the list. An old business name is kept as it is. */}

        {/* AYK-377: «وصف خدماتي», shown on the provider's card and page in every language. */}
        <div>
          <Input as="textarea" label={t('provider.services_description_mine')} value={provider.bio} rows={5} maxLength={2000}
            placeholder={t('provider.services_description_hint')} data-testid="provider-bio-input"
            onChange={(e) => setProvider({ ...provider, bio: e.target.value })} />
          <div className="text-[11.5px] text-fg-muted text-end mt-0.5" dir="ltr">{(provider.bio || '').length} / 2000</div>
        </div>
        <ProfessionsPicker serviceIds={provider.service_ids} disabled={saving}
          onChange={ids => setProvider(previous => ({ ...previous, service_ids: ids }))} />
        <CoverageDistrictsPicker cityId={provider.coverage_city_id || user?.city_id} value={provider.coverage} disabled={saving}
          onChange={ids => setProvider(previous => ({ ...previous, coverage: ids }))} />
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="mt-1 w-4 h-4 accent-primary shrink-0" checked={provider.also_client}
            onChange={e => setProvider(previous => ({ ...previous, also_client: e.target.checked }))} />
          <span><b>{t('auth.role_both')}</b> — {t('auth.role_both_hint')}</span>
        </label>
        <Input label={t('profile.experience_years')} type="number" min="0" max="100" value={provider.experience_years}
          onChange={event => setProvider(previous => ({ ...previous, experience_years: event.target.value }))} />

        <ServiceVenuePicker value={provider.location_mode} disabled={saving} onChange={mode => {
          gpsController.current?.abort();
          setLocating(false);
          setMapOpen(false);
          setProvider(previous => ({ ...previous, location_mode: mode }));
        }} />

        {provider.location_mode !== 'mobile' && (
          <>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="form-label" style={{ marginBottom: 0 }}>{t('provider.fixed_location')}</label>
              <Button type="button" variant="ghost" onClick={useMyLocation} loading={locating}>
                📍 {t('location.use_my_location')}
              </Button>
            </div>
            <Button variant="ghost" onClick={() => { gpsController.current?.abort(); setLocating(false); setMapOpen(true); }}>{t('location.pick_on_map')}</Button>
            {pickPos && (
              <div className="text-[11.5px] text-fg-subtle font-mono">
                {pickPos.latitude.toFixed(5)}, {pickPos.longitude.toFixed(5)}
              </div>
            )}
            <Input label={t('provider.fixed_address')} value={provider.fixed_address}
              onChange={(e) => setProvider({ ...provider, fixed_address: e.target.value })}
              maxLength={255} placeholder={t('location.address')} hint={t('provider.venue_publish_hint')} />
            <label htmlFor="provider-show-on-map" className="flex items-start gap-2 text-[13px] text-fg cursor-pointer">
              <input id="provider-show-on-map" name="show_location_on_map" type="checkbox" className="mt-1"
                checked={!!provider.show_location_on_map}
                onChange={event => setProvider(previous => ({ ...previous, show_location_on_map: event.target.checked }))} />
              <span>
                {t('map.show_on_map')}
                <span className="block text-[11.5px] text-fg-subtle">{t('map.show_on_map_hint')}</span>
              </span>
            </label>
          </>
        )}

        {provider.location_mode === 'mobile' && (
          <div className="px-3 py-2.5 rounded-card bg-info-soft text-info text-[12.5px]">
            🚗 {t('provider.mobile_explainer')}
          </div>
        )}

        {provider.location_mode === 'both' && <div className="px-3 py-2.5 rounded-card bg-info-soft text-info text-[12.5px]">
          {t('provider.both_explainer')}
        </div>}

        {provider.location_mode !== 'fixed' && <Input label={t('profile.service_radius')} type="number" min="1" max="200"
          value={provider.service_radius_km}
          onChange={(e) => setProvider({ ...provider, service_radius_km: Number(e.target.value) || 1 })} />}

        {/* AYK-314: the provider chooses whether their numbers appear on their page and in «دليلي». */}
        <fieldset className="space-y-2 border border-border rounded-card p-3" data-testid="provider-public-contact">
          <legend className="px-1 text-[13px] font-bold text-fg">📞 {t('provider_contact.title')}</legend>
          <p className="text-[12px] text-fg-subtle m-0">{t('provider_contact.hint')}</p>
          <label htmlFor="provider-show-phone" className="flex items-start gap-2 text-[13px] text-fg cursor-pointer">
            <input id="provider-show-phone" type="checkbox" className="mt-1" disabled={!user?.phone}
              checked={!!provider.show_phone && !!user?.phone}
              onChange={event => setProvider(previous => ({ ...previous, show_phone: event.target.checked }))} />
            <span>
              {t('provider_contact.show_phone')}
              <span className="block text-[11.5px] text-fg-subtle" dir="auto">
                {user?.phone ? <bdi dir="ltr">{user.phone}</bdi> : t('provider_contact.no_phone')}
              </span>
            </span>
          </label>
          <Input label={t('provider_contact.whatsapp')} type="tel" inputMode="tel" dir="ltr" maxLength={20}
            value={provider.whatsapp} placeholder="05xxxxxxxx" hint={t('provider_contact.whatsapp_hint')}
            onChange={(e) => setProvider({ ...provider, whatsapp: e.target.value })} />
          <label htmlFor="provider-show-whatsapp" className="flex items-start gap-2 text-[13px] text-fg cursor-pointer">
            <input id="provider-show-whatsapp" type="checkbox" className="mt-1"
              disabled={!String(provider.whatsapp || '').trim() && !user?.phone}
              checked={!!provider.show_whatsapp}
              onChange={event => setProvider(previous => ({ ...previous, show_whatsapp: event.target.checked }))} />
            <span>{t('provider_contact.show_whatsapp')}</span>
          </label>
        </fieldset>

        <Button type="submit" variant="primary" loading={saving} disabled={locating}>{t('common.save')}</Button>
      </form>
      <LocationPickerMap open={mapOpen && provider.location_mode !== 'mobile'} onClose={() => setMapOpen(false)}
        initialLat={pickPos?.latitude} initialLon={pickPos?.longitude}
        initialPointSelected={isValidCoordinates(pickPos?.latitude, pickPos?.longitude)}
        onConfirm={result => {
          gpsController.current?.abort();
          setLocating(false);
          setPickPos({ latitude: result.lat, longitude: result.lon });
          setProvider(previous => ({ ...previous, fixed_latitude: result.lat, fixed_longitude: result.lon }));
        }} />
    </div>
  );
}
