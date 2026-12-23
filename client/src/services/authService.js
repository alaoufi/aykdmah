import api, { getToken, setToken } from './api';
import { unsavedKeys } from '../utils/verifySaved';
let credentialRequest = 0;
let signingOut = Promise.resolve();

export async function login(credentials) {
  const request = ++credentialRequest;
  const previousToken = getToken();
  await signingOut;
  if (request !== credentialRequest) throw new DOMException('Session changed', 'AbortError');
  const { data } = await api.post('/auth/login', credentials);
  if (request !== credentialRequest || getToken() !== previousToken) throw new DOMException('Session changed', 'AbortError');
  if (data.data && data.data.token) setToken(data.data.token);
  return data.data;
}

export async function register(payload) {
  const request = ++credentialRequest;
  const previousToken = getToken();
  await signingOut;
  if (request !== credentialRequest) throw new DOMException('Session changed', 'AbortError');
  const { data } = await api.post('/auth/register', payload);
  if (request !== credentialRequest || getToken() !== previousToken) throw new DOMException('Session changed', 'AbortError');
  if (data?.success !== true || !data?.data?.user?.id || !data?.data?.user?.role || !data?.data?.token) throw new Error('Invalid registration response');
  if (data.data && data.data.token) setToken(data.data.token);
  return data.data;
}

export async function logout() {
  ++credentialRequest;
  const token = getToken();
  // Dispatch with the captured bearer before clearing local state immediately.
  const request = api.post('/auth/logout', null, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  setToken(null);
  signingOut = request.catch(() => { /* Local sign-out also completes offline. */ });
  await signingOut;
}

export async function me() {
  // At start-up the whole app waits for this: on a dead connection, try again after 10 s, not 30 (AYK-282).
  const { data } = await api.get('/auth/me', { timeout: 10000 });
  return data.data;
}

// AYK-334: the account was asked for only after the first drawing, so a signed-in person watched
// the loading sign for that long. main.jsx now asks at the first line and the app uses that answer.
let early = null;
export function startEarlyMe(token) {
  if (!token || early) return;
  // theme-init.js may have asked already, before this file was read; a missing or refused answer
  // from it is asked again here, so refusals are handled as everywhere else.
  const first = typeof window !== 'undefined' && window.__aykMe;
  if (first) window.__aykMe = null;
  early = { token, promise: first && first.token === token ? first.promise.then(data => data || me()) : me() };
  early.promise.catch(() => {}); // the app reads the failure when it takes the answer
}
export function takeEarlyMe(token) {
  const taken = early;
  early = null;
  return taken && taken.token === token ? taken.promise : null;
}

// Other devices are signed out; this one keeps going with the new session (AYK-216).
export async function changePassword(payload) {
  const token = getToken();
  const { data } = await api.put('/auth/password', payload);
  if (getToken() === token) setToken(data?.data?.token || null);
  return data;
}

// AYK-573: the answer is checked against what was sent (verifySaved), and the message names what was saved.
const LOCATION_KEYS = ['country_id', 'region_id', 'governorate_id', 'city_id', 'district_id', 'latitude', 'longitude', 'address'];
const guessSaved = payload => (LOCATION_KEYS.some(key => key in payload) ? 'location'
  : 'interest_category_ids' in payload ? 'interests'
    : 'request_alerts_off' in payload || 'notify_while_away' in payload ? 'alerts' : 'account');
export async function updateProfile(payload, { saved = guessSaved(payload || {}), quiet = false } = {}) {
  const { data } = await api.put('/users/me', payload, { saved, quiet, verify: res => unsavedKeys(payload, res.data?.data).length === 0 });
  return data.data;
}

export async function changeAccountType(payload, { quiet = false } = {}) {
  const { data } = await api.put('/users/me/role', payload, { quiet });
  return data.data;
}

export async function updateProviderProfile(payload) {
  const { data } = await api.put('/users/me/provider', payload, { saved: 'provider' });
  return data.data;
}

// Phone codes for sign-up and "forgot password" (AYK-016).
export async function sendPhoneCode(phone, purpose) {
  const { data } = await api.post('/auth/phone-code', { phone, purpose });
  return data.data;
}

export async function checkPhone(phone) {
  const { data } = await api.post('/auth/phone-check', { phone });
  return data.data;
}

export async function resetPassword(payload) {
  const { data } = await api.post('/auth/reset-password', payload);
  return data;
}
