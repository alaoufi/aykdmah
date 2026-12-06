import api from './api';
import i18n from '../i18n';

// AYK-249: several parts of one screen ask for the categories at once (the home page asked
// twice). One answer per language is shared for a minute; a failure is not kept.
const CATEGORIES_TTL = 60 * 1000;
let categoriesCache = null;

export function listCategories() {
  const lang = i18n.language || '';
  if (categoriesCache && categoriesCache.lang === lang && Date.now() - categoriesCache.at < CATEGORIES_TTL) return categoriesCache.promise;
  const promise = api.get('/categories').then(({ data }) => data.data);
  categoriesCache = { lang, at: Date.now(), promise };
  promise.catch(() => { if (categoriesCache?.promise === promise) categoriesCache = null; });
  return promise;
}

// AYK-547: «لم أجد المهنة المناسبة لي»: the profession waits for the administration. A 409 means it is already in the list
// (the error carries the profession to choose).
export async function suggestProfession(name) {
  const { data } = await api.post('/categories/suggestions', { name });
  return data;
}

export async function listServices(categoryId) {
  const params = {};
  if (categoryId) params.category_id = categoryId;
  const { data } = await api.get('/services', { params });
  return data.data;
}

export async function getService(id) {
  const { data } = await api.get(`/services/${id}`);
  return data.data;
}

// Public homepage stats — counts, views, activity. Cached server-side
// for 60s so it's cheap to call on every visit.
export async function getPublicStats() {
  const { data } = await api.get('/stats/public');
  return data.data;
}

export async function listRegions({ countryId } = {}) {
  const { data } = await api.get('/regions', { params: countryId ? { country_id: countryId } : {} });
  return Array.isArray(data?.data) ? data.data : [];
}

// Public list of enabled countries — used by register form, hero
// search, language switcher and currency formatter.
export async function listCountries() {
  try {
    const { data } = await api.get('/countries');
    if (Array.isArray(data?.data)) return data.data;
  } catch (_) {}
  return [];
}

// Reverse-geocode a GPS pair to { country, region, governorate,
// city } — used by the register form's "use my location" button.
export async function reverseGeocode({ lat, lon, signal }) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 8000);
  try {
    const { data } = await api.get('/geo/reverse', {
      params: { lat, lon }, timeout: 8000, signal: controller.signal,
    });
    return data.data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function listGovernorates(regionId) {
  const params = {};
  if (regionId) params.region_id = regionId;
  const { data } = await api.get('/governorates', { params });
  return Array.isArray(data?.data) ? data.data : [];
}

export async function listCities({ governorateId, regionId } = {}) {
  const params = {};
  if (governorateId) params.governorate_id = governorateId;
  if (regionId) params.region_id = regionId;
  const { data } = await api.get('/cities', { params });
  return Array.isArray(data?.data) ? data.data : [];
}

export async function listDistricts(cityId) {
  const params = {};
  if (cityId) params.city_id = cityId;
  const { data } = await api.get('/districts', { params });
  return Array.isArray(data?.data) ? data.data : [];
}

export async function getPublicSettings() {
  const { data } = await api.get('/settings/public');
  return data.data;
}

// Address search inside Saudi Arabia (OpenStreetMap data via the server).
export async function searchAddress(q, { signal } = {}) {
  const { data } = await api.get('/geo/search', { params: { q }, timeout: 10000, signal });
  return data.data.results;
}

export async function listNearbyProviders({ lat, lon, radiusKm, categoryId, serviceId, availableOnly, signal } = {}) {
  const params = { lat, lon, radius_km: radiusKm };
  if (availableOnly) params.available = '1';
  if (categoryId) params.category_id = categoryId;
  if (serviceId) params.service_id = serviceId;
  const { data } = await api.get('/providers/nearby', { params, signal });
  return data.data;
}

// Providers serving the signed-in user's area (or the given one) in a profession,
// featured first, then by rating (AYK-035).
export async function listMatchingProviders({ categoryId, categoryIds, serviceId, cityId, districtId, regionId, regionIds, matching = false, scope = '', board = null } = {}) {
  const params = {};
  if (regionId) params.region_id = regionId; // AYK-467
  if (regionIds) params.region_ids = regionIds; // AYK-475: "1,2"
  if (categoryIds) params.category_ids = categoryIds;
  // AYK-440: the home board, ranked by the server; `board`: { prof, area } filters.
  // AYK-450: the board's providers list is always seen as someone looking for a provider.
  if (board) { params.board = '1'; params.as = 'requester'; if (board.prof) params.f_prof = '1'; if (board.area) params.f_area = '1'; }
  if (scope && scope !== 'area') params.scope = scope; // AYK-397
  if (matching) params.matching = '1';
  if (categoryId) params.category_id = categoryId;
  if (serviceId) params.service_id = serviceId;
  if (cityId) params.city_id = cityId;
  if (districtId) params.district_id = districtId;
  const { data } = await api.get('/providers/matching', { params });
  return data.data;
}

// Per-profession numbers for the requester's area (AYK-036).
export async function getAreaStats({ cityId, districtId } = {}) {
  const params = {};
  if (cityId) params.city_id = cityId;
  if (districtId) params.district_id = districtId;
  const { data } = await api.get('/providers/area-stats', { params });
  return data.data;
}

// A provider's market in the neighbourhoods they cover (AYK-036).
export async function getMyMarket() {
  const { data } = await api.get('/providers/my-market');
  return data.data;
}
