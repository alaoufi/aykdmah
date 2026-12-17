const User = require('../models/User');
const { requiredFields } = require('../utils/formFields');
const { reviewsForViewer, hideRequesterNames } = require('../utils/requesterPrivacy');
const Review = require('../models/Review');
const { success, created, error, notFound, paginate, forbidden } = require('../utils/apiResponse');
const providerProfessions = require('../services/providerProfessions');
const asyncHandler = require('../utils/asyncHandler');
const { hashPassword } = require('../utils/hash');
const { validateUserLocation, booleanIntent, locationChanged, isCompleteAccountProfile, requireCompleteAccountProfile } = require('../utils/userLocation');
const { validateProviderServices } = require('../utils/providerServices');
const { validateCoverage, saveCoverage } = require('../utils/providerCoverage');
const { phoneNumber, publicContact } = require('../utils/providerContact');
const { validateAvailability } = require('../utils/providerAvailability');
const { hasPermission } = require('../middleware/roleCheck');
const { queryOne, query } = require('../config/database');
const { withUploadedFiles } = require('../utils/uploadPersistence');
const pick = (object, fields) => Object.fromEntries(fields.filter(key => object[key] !== undefined).map(key => [key, object[key]]));
const PUBLIC_USER_FIELDS = ['id', 'full_name', 'role', 'avatar', 'is_verified', 'is_online', 'city_id', 'district_id', 'country_id', 'region_id', 'governorate_id', 'city_name', 'city_name_ar', 'city_name_en', 'district_name', 'district_name_ar', 'district_name_en', 'governorate_name', 'governorate_name_ar', 'governorate_name_en', 'region_name', 'region_name_ar', 'region_name_en', 'country_name', 'country_name_ar', 'country_name_en'];
const { BIO_MAX, bioFor, readerOf } = require('../utils/providerBio');
const PUBLIC_PROVIDER_FIELDS = ['id', 'user_id', 'business_name', 'bio', 'experience_years', 'category_id', 'service_ids', 'service_radius_km', 'hourly_rate', 'cover_image', 'gallery', 'rating_avg', 'rating_count', 'completed_orders', 'is_trusted', 'is_featured_badge', 'location_mode', 'fixed_address', 'show_location_on_map', 'coverage_city_id', 'coverage_districts', 'availability'];
const validImageUrl = value => value === null || value === '' || (typeof value === 'string' && value.length <= 255 && /^(?:https?:\/\/|\/(?!\/))/i.test(value) && !/[\u0000-\u0020]/.test(value));

function disconnectUser(req, id) {
  const io = req.app.get('io');
  if (io) io.in(`user:${id}`).disconnectSockets(true);
}

const list = asyncHandler(async (req, res) => {
  const { role, search } = req.query;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
  const visibility = ['hidden', 'shown'].includes(req.query.visibility) ? req.query.visibility : undefined;
  const { items, total } = await User.listPaginated({ role, search, visibility, page, limit });
  return paginate(res, items, total, page, limit);
});

// AYK-549: one account in full for the administration (the ⋮ «تفاصيل»): who, where, what a provider offers, what they asked for, and their activity.
const adminDetails = asyncHandler(async (req, res) => {
  const user = await queryOne(`SELECT u.id, u.full_name, u.username, u.email, u.phone, u.facebook_id, u.role, u.is_admin, u.is_active, u.is_blocked, u.is_verified,
      u.hidden_at, u.referral_code, u.created_at, u.last_seen_at, u.ui_lang, u.also_client, c.name_ar AS city_name, d.name_ar AS district_name
    FROM users u LEFT JOIN cities c ON c.id = u.city_id LEFT JOIN districts d ON d.id = u.district_id WHERE u.id = ? AND u.deleted_at IS NULL`, [req.params.id]);
  if (!user) return notFound(res);
  const count = async (sql, params) => { try { return Number((await queryOne(sql, params))?.n) || 0; } catch (_) { return null; } };
  const isProvider = user.role === 'provider';
  const provider = isProvider || Number(user.also_client) === 1 ? await providerProfessions.details(user.id, req.lang) : { profile: null, professions: [], suggestions: [] };
  const activity = {
    requests: await count('SELECT COUNT(*) AS n FROM requests WHERE client_id = ? AND deleted_at IS NULL', [user.id]),
    offers: isProvider ? await count('SELECT COUNT(*) AS n FROM offers WHERE provider_id = ?', [user.id]) : null,
  };
  const profile = provider.profile ? pick(provider.profile, ['business_name', 'bio', 'experience_years', 'service_radius_km', 'verification_status', 'rating_avg', 'rating_count', 'completed_orders', 'hourly_rate']) : null;
  return success(res, { user, provider: { profile, professions: provider.professions, suggestions: provider.suggestions }, activity });
});

// PUT /api/users/:id/professions { service_ids } — the administration sets a provider's professions and services (AYK-555, the owner:
// «في الإدارة المستخدمين تعديل المهنة لمقدم الخدمة»). The same checks as the provider's own choice: real, active services, at least one.
const setProfessions = asyncHandler(async (req, res) => {
  const user = await queryOne('SELECT id, role FROM users WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
  if (!user) return notFound(res);
  if (user.role !== 'provider') return error(res, req.t('invalid_data'), 400);
  const picked = await validateProviderServices({ service_ids: req.body?.service_ids, any_category: true }, {}, { required: true, message: req.t('provider_services_required') });
  const existing = await queryOne('SELECT id FROM provider_profiles WHERE user_id = ?', [user.id]);
  if (existing) await query('UPDATE provider_profiles SET category_id = ?, service_ids = ? WHERE user_id = ?', [picked.category_id, JSON.stringify(picked.service_ids), user.id]);
  else await query('INSERT INTO provider_profiles (user_id, category_id, service_ids) VALUES (?, ?, ?)', [user.id, picked.category_id, JSON.stringify(picked.service_ids)]);
  await query(`INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description, ip_address, user_agent) VALUES (?, 'user_professions_update', 'user', ?, ?, ?, ?)`,
    [req.user.id, user.id, `services: ${picked.service_ids.join(',')}`.slice(0, 250), req.ip || null, String(req.get('user-agent') || '').slice(0, 250) || null]).catch(() => {});
  return success(res, await providerProfessions.details(user.id, req.lang), req.t('settings_updated'));
});

const getOne = asyncHandler(async (req, res) => {
  let user = await User.findById(req.params.id);
  if (!user) return notFound(res);
  const privateAccess = Number(req.user?.id) === Number(user.id) || hasPermission(req.user, 'users.manage');
  if (!privateAccess && (!user.is_active || user.is_blocked || user.role === 'admin')) return notFound(res);
  let provider = null;
  if (user.role === 'provider') {
    provider = await User.getProviderProfile(user.id);
  }
  // A provider hidden by the administration is not reachable by a direct link either.
  if (!privateAccess && provider?.hidden_at) return notFound(res);
  // AYK-504: an account the administration hid is not reachable by a direct link either.
  if (!privateAccess && await queryOne('SELECT 1 AS hidden FROM users WHERE id = ? AND hidden_at IS NOT NULL', [user.id])) return notFound(res);
  const rawProvider = provider;
  if (!privateAccess) {
    user = pick(user, user.role === 'client' ? ['id','role','full_name','avatar','is_verified'] : PUBLIC_USER_FIELDS);
    await hideRequesterNames(req.user?.id,[user],req.t('requester_label'));
    if (user.role === 'client') user.avatar = null;
    const fullProvider = provider;
    if (provider) provider = pick(provider, PUBLIC_PROVIDER_FIELDS);
    // The exact work location is public only when the provider opted in to the map.
    if (provider && Number(fullProvider.show_location_on_map) === 1 && fullProvider.location_mode !== 'mobile'
        && fullProvider.fixed_latitude != null && fullProvider.fixed_longitude != null) {
      provider.fixed_latitude = Number(fullProvider.fixed_latitude);
      provider.fixed_longitude = Number(fullProvider.fixed_longitude);
    }
  }
  // The numbers the provider chose to show to everyone (AYK-314).
  if (provider) Object.assign(provider, publicContact(rawProvider));
  // AYK-555 (the owner: «فصل الاسم عن المهنة»): the professions, apart from the name, on the provider's page.
  if (provider) provider.professions = await providerProfessions.publicList(user.id).catch(() => []);
  // AYK-377: the description in the reader's language too (the whole text on this page).
  if (provider && rawProvider) { const { bio_translated } = bioFor(rawProvider, readerOf(req), BIO_MAX); if (bio_translated) provider.bio_translated = bio_translated; else delete provider.bio_translated; }
  return success(res, { user, provider });
});

// AYK-344: the person chose another language; it becomes the account's language on every device.
const SITE_LANGS = new Set(['ar', 'en', 'ur', 'bn', 'hi', 'ml', 'fil', 'id', 'ne', 'am', 'tr']);
const setLanguage = asyncHandler(async (req, res) => {
  const lang = String(req.body?.lang || '').toLowerCase();
  if (!SITE_LANGS.has(lang)) return error(res, req.t('invalid_data'), 400);
  await query('UPDATE users SET ui_lang = ? WHERE id = ?', [lang, req.user.id]);
  return success(res, { ui_lang: lang });
});

const updateMe = asyncHandler(async (req, res) => {
  const current = await User.findById(req.user.id);
  const payload = { ...req.body };
  if (payload.avatar !== undefined && !validImageUrl(payload.avatar)) return error(res, req.t('invalid_data'), 400);
  if (payload.phone !== undefined) {
    if (payload.phone !== null && typeof payload.phone !== 'string') return error(res, req.t('invalid_data'), 400);
    payload.phone = String(payload.phone || '').trim().replace(/[\s()-]/g, '') || null;
    if (payload.phone && (payload.phone.length > 30 || !/^[+\d\s()-]+$/.test(payload.phone))) return error(res, req.t('phone_invalid'), 400);
    const other = payload.phone && await User.findByPhone(payload.phone);
    if (other && Number(other.id) !== Number(req.user.id)) return error(res, req.t('phone_taken'), 409);
  }
  if (payload.full_name !== undefined) {
    if (typeof payload.full_name !== 'string') return error(res, req.t('invalid_data'), 400);
    payload.full_name = payload.full_name.trim();
    if (payload.full_name.length < 2 || payload.full_name.length > 150) return error(res, req.t('name_length'), 400);
  }
  // AYK-418/438/439: the requester's choices, off until turned on: name, phone and WhatsApp shown to
  // service providers (1) or hidden (0); others may share my requests (allow_request_share).
  for (const flag of ['share_name', 'share_phone', 'share_whatsapp', 'allow_request_share', 'request_alerts', 'request_alerts_off', 'notify_while_away', 'marketing_opt_in']) {
    if (payload[flag] === undefined) continue;
    if (![0, 1, true, false, '0', '1'].includes(payload[flag])) return error(res, req.t('invalid_data'), 400);
    payload[flag] = [1, true, '1'].includes(payload[flag]) ? 1 : 0;
  }
  // AYK-447: the sections a requester chose for «مشابه لطلبي» (none to 30 active professions).
  if (payload.interest_category_ids !== undefined) {
    const list = payload.interest_category_ids;
    if (list !== null && (!Array.isArray(list) || list.length > 30 || !list.every(id => /^[1-9][0-9]{0,9}$/.test(String(id))))) return error(res, req.t('invalid_data'), 400);
    const ids = [...new Set((list || []).map(Number))];
    if (ids.length) {
      const found = await query(`SELECT id FROM categories WHERE is_active = 1 AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(', ')})`, ids);
      if (found.length !== ids.length) return error(res, req.t('invalid_data'), 400);
    }
    payload.interest_category_ids = ids.length ? JSON.stringify(ids) : null;
  }
  if (payload.marketing_opt_in !== undefined) payload.marketing_opt_in_at = payload.marketing_opt_in ? new Date() : null;
  if (payload.whatsapp_number !== undefined) {
    if (payload.whatsapp_number === null || String(payload.whatsapp_number).trim() === '') payload.whatsapp_number = null;
    else if (typeof payload.whatsapp_number !== 'string' || !(payload.whatsapp_number = phoneNumber(payload.whatsapp_number))) return error(res, req.t('invalid_data'), 400);
  }
  const location = await validateUserLocation(req.body, current, req.t('invalid_data'));
  Object.assign(payload, location);
  const completingProfile = booleanIntent(payload.complete_profile, req.t('invalid_data'));
  const contactChanged = (payload.full_name !== undefined && payload.full_name !== String(current.full_name || '').trim()) ||
    (payload.phone !== undefined && payload.phone !== (String(current.phone || '').trim().replace(/[\s()-]/g, '') || null));
  if (completingProfile || ((contactChanged || locationChanged(location, current)) && await isCompleteAccountProfile(current))) {
    await requireCompleteAccountProfile({ ...current, ...payload }, req.t('account_profile_required'), { confirmed: completingProfile });
  }
  let user;
  try { user = await User.update(req.user.id, payload); }
  catch (err) {
    if (err.code === '23505' && String(err.constraint || '').includes('phone')) return error(res, req.t('phone_taken'), 409);
    throw err;
  }
  return success(res, user, req.t('profile_updated'));
});

const updateProvider = asyncHandler(async (req, res) => {
  if (req.user.role !== 'provider' && req.user.role !== 'admin') {
    return forbidden(res);
  }
  if (req.user.role === 'admin' && !hasPermission(req.user, 'users.manage')) return forbidden(res);
  // AYK-383: in the administration an account manages others' work pages, never its own site self.
  if (req.user.role === 'admin' && !req.body.user_id) return forbidden(res);
  const userId = req.user.role === 'admin' && req.body.user_id ? req.body.user_id : req.user.id;
  if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0) return error(res, req.t('invalid_data'), 400);
  const target = await User.findById(userId);
  if (!target || target.role !== 'provider') return notFound(res);
  const payload = { ...req.body };
  const currentProfile = await User.getProviderProfile(userId);
  // A provider always keeps at least one profession (AYK-027).
  if (payload.any_category === true && Array.isArray(payload.service_ids) && payload.service_ids.length === 0) return error(res, req.t('provider_services_required'), 400);
  Object.assign(payload, await validateProviderServices(payload, currentProfile || {}, { message: req.t('invalid_data') }));
  if (payload.cover_image !== undefined && !validImageUrl(payload.cover_image)) return error(res, req.t('invalid_data'), 400);
  if (payload.show_location_on_map !== undefined) {
    if (![0, 1, true, false, '0', '1'].includes(payload.show_location_on_map)) return error(res, req.t('invalid_data'), 400);
    payload.show_location_on_map = [1, true, '1'].includes(payload.show_location_on_map) ? 1 : 0;
  }
  // The numbers shown on the page and in «دليلي» (AYK-314): off until the provider turns them on.
  for (const flag of ['show_phone', 'show_whatsapp']) {
    if (payload[flag] === undefined) continue;
    if (![0, 1, true, false, '0', '1'].includes(payload[flag])) return error(res, req.t('invalid_data'), 400);
    payload[flag] = [1, true, '1'].includes(payload[flag]) ? 1 : 0;
  }
  if (payload.whatsapp !== undefined) {
    if (payload.whatsapp === null || String(payload.whatsapp).trim() === '') payload.whatsapp = null;
    else if (typeof payload.whatsapp !== 'string' || !(payload.whatsapp = phoneNumber(payload.whatsapp))) return error(res, req.t('invalid_data'), 400);
  }
  if (payload.location_mode !== undefined && !['fixed', 'mobile', 'both'].includes(payload.location_mode)) return error(res, req.t('invalid_data'), 400);
  if (payload.service_radius_km !== undefined && (!Number.isFinite(Number(payload.service_radius_km)) || Number(payload.service_radius_km) < 1 || Number(payload.service_radius_km) > 200)) return error(res, req.t('invalid_data'), 400);
  for (const [field, max] of [['business_name', 200], ['bio', BIO_MAX], ['fixed_address', 255], ['cover_image', 255]]) {
    if (payload[field] !== undefined && payload[field] !== null && (typeof payload[field] !== 'string' || payload[field].length > max)) return error(res, req.t('invalid_data'), 400);
  }
  for (const [field, max] of [['experience_years', 100], ['hourly_rate', 10000000]]) {
    if (payload[field] !== undefined && payload[field] !== null && (!['number', 'string'].includes(typeof payload[field]) || !Number.isFinite(Number(payload[field])) || Number(payload[field]) < 0 || Number(payload[field]) > max)) return error(res, req.t('invalid_data'), 400);
  }
  if (payload.gallery !== undefined && (!Array.isArray(payload.gallery) || payload.gallery.length > 30 || payload.gallery.some(url => !validImageUrl(url) || !url))) return error(res, req.t('invalid_data'), 400);
  if (payload.fixed_latitude !== undefined || payload.fixed_longitude !== undefined) {
    const current = await User.getProviderProfile(userId);
    const point = await validateUserLocation({
      ...(payload.fixed_latitude !== undefined ? { latitude: payload.fixed_latitude } : {}),
      ...(payload.fixed_longitude !== undefined ? { longitude: payload.fixed_longitude } : {}),
    }, { latitude: current?.fixed_latitude, longitude: current?.fixed_longitude }, req.t('invalid_data'));
    payload.fixed_latitude = point.latitude;
    payload.fixed_longitude = point.longitude;
  }
  if ((payload.location_mode ?? currentProfile?.location_mode) === 'mobile') {
    payload.fixed_latitude = null;
    payload.fixed_longitude = null;
    payload.fixed_address = null;
  }
  Object.assign(payload, validateAvailability(payload, req.t('invalid_data')));
  const coverage = await validateCoverage(payload, { cityId: currentProfile?.coverage_city_id || target.city_id, message: req.t('invalid_data') });
  if (payload.also_client !== undefined && ![true, false, 0, 1, '0', '1'].includes(payload.also_client)) return error(res, req.t('invalid_data'), 400);
  if (coverage) await saveCoverage(query, userId, coverage);
  if (payload.also_client !== undefined) await query('UPDATE users SET also_client = ? WHERE id = ?', [[true, 1, '1'].includes(payload.also_client) ? 1 : 0, userId]);
  const profile = await User.updateProviderProfile(userId, payload);
  // AYK-377: the description in the 11 languages, without waiting.
  if (payload.bio !== undefined && profile?.id) require('../services/contentTranslation').later('provider_profiles', profile.id);
  // AYK-322: an invited provider starts to count for their marketer once they have services.
  require('../services/walletService').settleCountRewardsForInvited(userId).catch(() => {});
  return success(res, profile, req.t('provider_updated'));
});

const getProviderReviews = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const { items, total } = await Review.findByProvider(req.params.id, { page, limit });
  return paginate(res, await reviewsForViewer(items,req.user?.id,req.t('requester_label')), total, page, limit);
});

const block = asyncHandler(async (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) {
    return error(res, req.t('cannot_block_self'));
  }
  if (!await User.setBlocked(req.params.id, true, req.user)) return notFound(res);
  disconnectUser(req, req.params.id);
  return success(res, null, req.t('user_blocked'));
});

const unblock = asyncHandler(async (req, res) => {
  if (!await User.setBlocked(req.params.id, false, req.user)) return notFound(res);
  disconnectUser(req, req.params.id);
  return success(res, null, req.t('user_unblocked'));
});

// AYK-504 (the owner): «إخفاء»: the account disappears from everything other people see, even from their chats.
const setHidden = hidden => asyncHandler(async (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) return error(res, req.t('invalid_data'));
  const done = await User.setHidden(req.params.id, hidden, req.user);
  if (!done) return notFound(res);
  return success(res, { id: Number(done.id), hidden: Boolean(done.hidden_at) }, req.t('updated'));
});
const hide = setHidden(true);
const show = setHidden(false);

const remove = asyncHandler(async (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) {
    return error(res, req.t('cannot_delete_self'));
  }
  if (!await User.softDelete(req.params.id, req.user)) return notFound(res);
  disconnectUser(req, req.params.id);
  return success(res, null, req.t('user_deleted'));
});

const createByAdmin = asyncHandler(async (req, res) => {
  const { full_name, username, email, phone, facebook_id, password, role } = req.body;
  if (!full_name || !password || !role) return error(res, req.t('invalid_data'));
  if (!['client', 'provider', 'admin'].includes(role)) return error(res, req.t('invalid_data'), 400);
  // AYK-383: the administration's rights are a separate mark (is_admin); role is the site role.
  const makeAdmin = role === 'admin' || req.body.is_admin === true || Number(req.body.is_admin) === 1;
  if (makeAdmin && !hasPermission(req.user, 'admins.manage')) return forbidden(res);
  // Need at least one identifier
  if (!username && !email && !phone && !facebook_id) return error(res, req.t('need_one_identifier'));

  if (email && await User.findByEmail(email)) return error(res, req.t('email_taken'));
  if (phone && await User.findByPhone(phone)) return error(res, req.t('phone_taken'));
  if (username && await User.findByUsername(username)) return error(res, req.t('username_taken'));
  if (facebook_id && await User.findByFacebookId(facebook_id)) return error(res, req.t('facebook_taken'));

  const password_hash = await hashPassword(password);
  const location = await validateUserLocation(req.body, {}, req.t('invalid_data'));
  let id;
  try { id = await User.create({
    full_name, username: username || null, email: email || null,
    phone: phone || null, facebook_id: facebook_id || null,
    password_hash, role,
    ...location,
    is_active: req.body.is_active,
  }); } catch (err) {
    if (duplicateError(req, res, err)) return undefined;
    throw err;
  }
  if (makeAdmin && role !== 'admin') await query('UPDATE users SET is_admin = 1 WHERE id = ?', [id]);
  const user = await User.findById(id);
  return created(res, user, req.t('account_created'));
});

// A duplicate sign-in field names itself (AYK-237): «البريد مسجل مسبقًا» on the email field, not a
// generic «تحقق من البيانات».
function duplicateField(err) {
  if (err?.code !== '23505') return null;
  const text = `${err.constraint || ''} ${err.detail || ''}`.toLowerCase();
  return ['email', 'username', 'phone', 'facebook'].find(field => text.includes(field)) || 'other';
}
function duplicateError(req, res, err) {
  const field = duplicateField(err);
  if (!field) return null;
  if (field === 'other') return error(res, req.t('invalid_data'), 409);
  return error(res, req.t(`${field}_taken`), 409, { field: field === 'facebook' ? 'facebook_id' : field });
}

const updateByAdmin = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.avatar !== undefined && !validImageUrl(data.avatar)) return error(res, req.t('invalid_data'), 400);
  delete data.password_hash;
  if (data.password) {
    data.password_hash = await hashPassword(data.password);
    delete data.password;
  }
  if (data.is_blocked !== undefined) data.is_blocked = data.is_blocked === true || data.is_blocked === 1 ? 1 : 0;
  if (data.is_active !== undefined) data.is_active = data.is_active === true || data.is_active === 1 ? 1 : 0;
  if (data.is_verified !== undefined) data.is_verified = data.is_verified === true || data.is_verified === 1 ? 1 : 0;
  const current = await User.findById(req.params.id);
  if (!current) return notFound(res);
  Object.assign(data, await validateUserLocation(req.body, current, req.t('invalid_data')));
  let user;
  try { user = await User.adminUpdate(req.params.id, data, req.user); }
  catch (err) {
    if (duplicateError(req, res, err)) return undefined;
    throw err;
  }
  if (!user) return notFound(res);
  if (['password_hash', 'role', 'is_active', 'is_blocked', 'email', 'phone', 'username', 'facebook_id'].some(key => data[key] !== undefined)) disconnectUser(req, req.params.id);
  return success(res, user, req.t('profile_updated'));
});

// PUT /users/me/role { role: client | provider | both, service_ids, coverage_district_ids, location_mode, fixed_latitude, fixed_longitude }
// Lets an account fix the type chosen at sign-up. Work in progress is never
// orphaned: a provider with assigned jobs cannot leave, and a client with open
// requests can only move to "both". A former provider's profile is kept and reused.
const ACTIVE_REQUEST = ['open', 'assigned', 'in_progress'];
const changeRole = asyncHandler(async (req, res) => {
  const target = req.body.role;
  if (!['client', 'provider', 'both'].includes(target)) return error(res, req.t('type_invalid'), 400);
  const user = await queryOne(`SELECT id, role, to_jsonb(users)->>'also_client' AS also_client, city_id, district_id FROM users WHERE id = ? AND deleted_at IS NULL`, [req.user.id]);
  if (!user) return forbidden(res);
  // Each refusal says why and carries what the page needs to offer the way out (AYK-219).
  if (user.role === 'admin') return error(res, req.t('role_change_admin'), 403, { code: 'admin_account' });
  if (!['client', 'provider'].includes(user.role)) return forbidden(res);
  const current = user.role === 'client' ? 'client' : Number(user.also_client) === 1 ? 'both' : 'provider';
  if (current === target) return success(res, await User.findById(user.id), req.t('updated'));

  const placeholders = ACTIVE_REQUEST.map(() => '?').join(', ');
  if (target === 'client') {
    // Name the jobs that block the change, so the user can open and finish them (AYK-070).
    const jobs = await query(`SELECT id, title, status FROM requests WHERE assigned_provider_id = ? AND status IN ('assigned', 'in_progress') AND deleted_at IS NULL ORDER BY id LIMIT 20`, [user.id]);
    if (jobs.length) return error(res, req.t('role_change_active_jobs'), 409, { code: 'active_jobs', jobs: jobs.map(j => ({ id: j.id, title: j.title, status: j.status })) });
  }
  if (target === 'provider' && current !== 'provider') {
    const own = await query(`SELECT id, title, status FROM requests WHERE client_id = ? AND status IN (${placeholders}) AND deleted_at IS NULL ORDER BY id LIMIT 20`, [user.id, ...ACTIVE_REQUEST]);
    if (own.length) return error(res, req.t('role_change_open_requests'), 409, { code: 'open_requests', jobs: own.map(j => ({ id: j.id, title: j.title, status: j.status })) });
  }

  // Becoming a provider needs the same work details as a provider sign-up,
  // unless an earlier provider profile already holds them.
  let profile = null;
  if (target !== 'client' && user.role === 'client') {
    // Read the kept profile directly: the public provider view hides non-provider accounts.
    const existing = await queryOne('SELECT service_ids FROM provider_profiles WHERE user_id = ?', [user.id]);
    const hasServices = Array.isArray(existing?.service_ids) && existing.service_ids.length > 0;
    const supplied = req.body.service_ids !== undefined;
    if (!existing || !hasServices || supplied) {
      const mode = req.body.location_mode === undefined ? 'mobile' : req.body.location_mode;
      if (!['fixed', 'mobile', 'both'].includes(mode)) return error(res, req.t('invalid_data'), 400);
      profile = { location_mode: mode, fixed_latitude: null, fixed_longitude: null };
      if (mode !== 'mobile') {
        const point = await validateUserLocation({ latitude: req.body.fixed_latitude, longitude: req.body.fixed_longitude }, {}, req.t('invalid_data'));
        if (point.latitude == null || point.longitude == null) return error(res, req.t('provider_venue_point_required'), 400);
        profile.fixed_latitude = point.latitude;
        profile.fixed_longitude = point.longitude;
      }
      // AYK-411 (the owner: simple sign-up): right after sign-up the provider only picks professions,
      // or writes one that is missing (sent to the administration); the area comes later from «ملفي».
      const quick = req.body.quick === true;
      const wroteOwn = quick && typeof req.body.suggested_profession === 'string'
        && req.body.suggested_profession.trim().length >= 2 && req.body.suggested_profession.trim().length <= 80;
      Object.assign(profile, await validateProviderServices({ service_ids: req.body.service_ids ?? [], any_category: true }, {}, {
        required: !wroteOwn, message: req.t('provider_services_required'),
      }));
      // Coverage made optional in «حقول النماذج» (AYK-218): left empty, it is the account's own district.
      const chosen = Array.isArray(req.body.coverage_district_ids) && req.body.coverage_district_ids.length > 0;
      const coverageInput = !chosen && user.district_id && !(await requiredFields('account_type')).has('coverage')
        ? { ...req.body, coverage_district_ids: [Number(user.district_id)] } : req.body;
      profile.coverage = quick
        ? await validateCoverage(coverageInput, { cityId: user.city_id, required: true, message: req.t('provider_area_required') }).catch(() => null)
        : await validateCoverage(coverageInput, { cityId: user.city_id, required: true, message: req.t('provider_area_required') });
    }
  }

  // AYK-555 (the owner: «فصل الاسم عن المهنة عند التسجيل»): the provider's name comes with the profession step, as its own field.
  const nameGiven = req.body.full_name !== undefined && req.body.full_name !== null;
  const fullName = nameGiven && typeof req.body.full_name === 'string' ? req.body.full_name.trim() : '';
  if (nameGiven && (fullName.length < 2 || fullName.length > 150)) return error(res, req.t('invalid_data'), 400);

  const { transaction } = require('../config/database');
  await transaction(async conn => {
    if (target === 'client') {
      // Pending bids from an account that no longer provides services are withdrawn.
      await conn.execute(`UPDATE offers SET status = 'withdrawn' WHERE provider_id = ? AND status = 'pending'`, [user.id]);
      await conn.execute(`UPDATE users SET role = 'client', also_client = 0 WHERE id = ?`, [user.id]);
      return;
    }
    await conn.execute(`UPDATE users SET role = 'provider', also_client = ? WHERE id = ?`, [target === 'both' ? 1 : 0, user.id]);
    if (nameGiven) await conn.execute('UPDATE users SET full_name = ? WHERE id = ?', [fullName, user.id]);
    if (!profile) return;
    const [[row]] = await conn.query('SELECT id FROM provider_profiles WHERE user_id = ?', [user.id]);
    const values = [profile.location_mode, profile.fixed_latitude, profile.fixed_longitude, profile.category_id ?? null,
      profile.service_ids ? JSON.stringify(profile.service_ids) : null];
    if (row) {
      await conn.execute(`UPDATE provider_profiles SET location_mode = ?, fixed_latitude = ?, fixed_longitude = ?, category_id = ?, service_ids = ? WHERE user_id = ?`, [...values, user.id]);
    } else {
      await conn.execute(`INSERT INTO provider_profiles (location_mode, fixed_latitude, fixed_longitude, category_id, service_ids, user_id) VALUES (?, ?, ?, ?, ?, ?)`, [...values, user.id]);
    }
    if (profile.coverage) await saveCoverage((sql, params) => conn.execute(sql, params), user.id, profile.coverage);
  });
  // AYK-412: an invited account counts for whoever invited it once it is a provider with professions.
  if (target !== 'client') require('../services/walletService').settleCountRewardsForInvited(user.id).catch(() => {});
  // AYK-549: a provider who wrote their own profession at sign-up has none in the list yet; what they wrote is kept as their request
  // for the administration (shown on the account, and in «مهن تنتظر الموافقة»), not only as a message.
  const written = req.body.quick === true && typeof req.body.suggested_profession === 'string' ? req.body.suggested_profession.trim() : '';
  if (target !== 'client' && written.length >= 2 && written.length <= 80) await require('./professionSuggestionController').record({ userId: user.id, name: written, lang: req.lang }).catch(() => {});
  return success(res, await User.findById(user.id), req.t('account_type_changed'));
});

// POST /api/users/me/avatar — one image (JPEG, PNG or WebP) becomes the account's photo (AYK-161).
const uploadAvatar = asyncHandler(async (req, res) => {
  if (!req.file) return error(res, req.t('invalid_data'), 400);
  const avatar = await withUploadedFiles([req.file], { ownerId: req.user.id, scope: 'avatars', scopeId: req.user.id }, async ([file]) => {
    await query('UPDATE users SET avatar = ? WHERE id = ?', [file.file_url, req.user.id]);
    return file.file_url;
  });
  return success(res, { avatar }, req.t('updated'));
});

module.exports = {
  adminDetails,
  setProfessions,
  uploadAvatar,
  changeRole,
  list, getOne, updateMe, setLanguage, updateProvider, getProviderReviews,
  block, unblock, hide, show, remove, createByAdmin, updateByAdmin,
};
