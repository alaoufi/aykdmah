const { query, queryOne, transaction, tableHasColumn } = require('../config/database');
const { hasPermission, canManageAdmin } = require('../middleware/roleCheck');
const { sanitizePermissions, expandPermissions, grantCovers } = require('../config/permissions');
const { ApiError } = require('../middleware/errorHandler');
const ProviderBadge = require('./ProviderBadge');
const Subscription = require('./Subscription');
const { accountAddress } = require('../utils/userLocation');

function parseIdList(value) {
  if (Array.isArray(value)) return value.map(Number).filter(Number.isSafeInteger);
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isSafeInteger) : []; }
  catch (_) { return []; }
}

const SELECT_FIELDS = `
  u.id, u.full_name, u.username, u.email, u.phone, u.facebook_id, u.role, u.avatar,
  u.is_active, u.is_blocked, u.is_verified, u.is_online,
  u.city_id, u.district_id, u.latitude, u.longitude,
  u.last_seen_at, u.created_at, u.must_change_password, u.referral_code
`;

// Hydrate admin-only fields (is_super_admin, permissions) when they
// exist on the schema. Returning them makes the JWT auth middleware
// able to enforce per-section access without an extra query.
function hydrateAdmin(row) {
  if (!row) return row;
  if (typeof row.permissions === 'string') {
    try { row.permissions = JSON.parse(row.permissions); } catch (_) { row.permissions = []; }
  }
  if (!Array.isArray(row.permissions)) row.permissions = [];
  row.permission_grants = sanitizePermissions(row.permissions);
  row.permissions = expandPermissions(row.permission_grants);
  row.is_super_admin = row.is_super_admin === 1 || row.is_super_admin === true ? 1 : 0;
  return row;
}
const isAdminRow = row => Boolean(row) && (Number(row.is_admin) === 1 || row.role === 'admin');

async function findById(id) {
  const [hasAdminCols, hasCountry, hasRegion, hasGov, hasCityRegion, hasRegionCountry, hasCountries, hasAlsoClient] = await Promise.all([
    tableHasColumn('users', 'is_super_admin'), tableHasColumn('users', 'country_id'),
    tableHasColumn('users', 'region_id'), tableHasColumn('users', 'governorate_id'),
    tableHasColumn('cities', 'region_id'), tableHasColumn('regions', 'country_id'),
    tableHasColumn('countries', 'id'), tableHasColumn('users', 'also_client'),
  ]);
  const hasAdminFlag = await tableHasColumn('users', 'is_admin');
  const hasContact = await tableHasColumn('users', 'share_phone'); // AYK-418
  const hasShareName = await tableHasColumn('users', 'share_name'); // AYK-438
  const hasAllowShare = await tableHasColumn('users', 'allow_request_share'); // AYK-439
  const hasAlerts = await tableHasColumn('users', 'request_alerts'); // AYK-443
  const hasAlertsOff = await tableHasColumn('users', 'request_alerts_off'); // AYK-456
  const hasAway = await tableHasColumn('users', 'notify_while_away'); // AYK-484
  const hasInterests = await tableHasColumn('users', 'interest_category_ids'); // AYK-447
  const extra = (hasAdminCols ? ', u.is_super_admin, u.permissions' : '') + (hasAlsoClient ? ', u.also_client' : '') + (hasAdminFlag ? ', u.is_admin' : '')
    + (hasContact ? ', u.share_phone, u.share_whatsapp, u.whatsapp_number, u.marketing_opt_in' : '') + (hasShareName ? ', u.share_name' : '') + (hasAllowShare ? ', u.allow_request_share' : '') + (hasAlerts ? ', u.request_alerts' : '') + (hasAlertsOff ? ', u.request_alerts_off' : '') + (hasAway ? ', u.notify_while_away' : '') + (hasInterests ? ', u.interest_category_ids' : '');
  const govId = hasGov ? 'COALESCE(u.governorate_id, c.governorate_id)' : 'c.governorate_id';
  const regionPaths = [hasRegion && 'u.region_id', hasCityRegion && 'c.region_id', 'g.region_id'].filter(Boolean);
  const regionId = regionPaths.length > 1 ? `COALESCE(${regionPaths.join(', ')})` : regionPaths[0];
  const countryPaths = [hasCountry && 'u.country_id', hasRegionCountry && 'r.country_id'].filter(Boolean);
  const countryId = countryPaths.length > 1 ? `COALESCE(${countryPaths.join(', ')})` : countryPaths[0] || 'NULL';
  const names = (alias, label) => `${alias}.name_ar AS ${label}_name, ${alias}.name_ar AS ${label}_name_ar, ${alias}.name_en AS ${label}_name_en`;
  const row = await queryOne(
    `SELECT ${SELECT_FIELDS}${extra}, up.address,
            ${countryId} AS country_id, ${regionId} AS region_id, ${govId} AS governorate_id,
            ${names('c', 'city')}, ${names('d', 'district')}, ${names('g', 'governorate')}, ${names('r', 'region')}
            ${hasCountries ? `, ${names('co', 'country')}` : ', NULL AS country_name, NULL AS country_name_ar, NULL AS country_name_en'}
     FROM users u
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN cities c ON u.city_id = c.id
     LEFT JOIN districts d ON u.district_id = d.id
     LEFT JOIN governorates g ON g.id = ${govId}
     LEFT JOIN regions r ON r.id = ${regionId}
     ${hasCountries ? `LEFT JOIN countries co ON co.id = ${countryId}` : ''}
     WHERE u.id = ? AND u.deleted_at IS NULL`,
    [id]
  );
  return hydrateAdmin(row);
}

async function findByEmail(email) {
  const exact = await queryOne(
    'SELECT * FROM users WHERE email = ? AND deleted_at IS NULL LIMIT 1',
    [email]
  );
  if (exact) return exact;
  const matches = await query('SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND deleted_at IS NULL LIMIT 2', [email]);
  return matches.length === 1 ? matches[0] : null;
}

async function findByPhone(phone) {
  const exact = await queryOne(
    'SELECT * FROM users WHERE phone = ? AND deleted_at IS NULL LIMIT 1',
    [phone]
  );
  if (exact) return exact;
  const matches = await query("SELECT * FROM users WHERE REGEXP_REPLACE(phone, '[[:space:]()-]', '', 'g') = ? AND deleted_at IS NULL LIMIT 2", [String(phone).replace(/[\s()-]/g, '')]);
  return matches.length === 1 ? matches[0] : null;
}

async function findByIdRaw(id) {
  // Like findById but returns every column (incl. password_hash). Used
  // by change-password / login refreshes.
  return queryOne('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL LIMIT 1', [id]);
}

async function findByUsername(username) {
  return queryOne(
    'SELECT * FROM users WHERE username = ? AND deleted_at IS NULL LIMIT 1',
    [username]
  );
}

async function findByFacebookId(facebookId) {
  return queryOne(
    'SELECT * FROM users WHERE facebook_id = ? AND deleted_at IS NULL LIMIT 1',
    [facebookId]
  );
}

// Universal lookup: tries every identifier the user might have signed
// up with. Used by /auth/login so the form can accept any of them in a
// single field.
// Hidden direction marks and spaces that copying adds, Arabic and Persian digits as Latin digits.
function cleanIdentifier(value) {
  return String(value ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u061C]/g, '')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .trim();
}
// The number as typed, and the same Saudi mobile written the way accounts keep it (05XXXXXXXX).
function phoneForms(value) {
  const typed = value.replace(/[\s\-().]/g, '');
  const digits = typed.replace(/^\+/, '').replace(/^00/, '');
  let local = typed;
  if (/^9665\d{8}$/.test(digits)) local = `0${digits.slice(3)}`;
  else if (/^5\d{8}$/.test(digits)) local = `0${digits}`;
  return [typed, local];
}

async function findByIdentifier(identifier) {
  if (typeof identifier !== 'string') return null;
  // A number pasted from WhatsApp or the contacts comes as «\u202A+966 50 123 4567\u202C»: hidden
  // direction marks, spaces, Arabic digits, the country code. All are read as the same number.
  const v = cleanIdentifier(identifier);
  if (!v) return null;
  const phones = /^[\d+\s\-().]+$/.test(v) ? phoneForms(v) : [];
  const phone = phones[0] || null, phone2 = phones[1] || phone;
  // The customer number (referral_code) is a sign-in identifier too.
  // AYK-353: digits only now (27, 431); an older letter code (AB12) still signs in.
  const code = /^(\d{2,6}|[A-Za-z]{2,4}\d{2,4})$/.test(v) ? v.toUpperCase() : null;
  const rows = await query(`SELECT * FROM users WHERE deleted_at IS NULL AND
    (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) OR facebook_id = ? OR REGEXP_REPLACE(phone, '[[:space:]()-]', '', 'g') IN (?, ?) OR referral_code = ? OR legacy_referral_code = ?
    OR id = (SELECT user_id FROM account_number_aliases WHERE code = ?)) LIMIT 2`, [v, v, v, phone, phone2, code, code, code]);
  // Dirty legacy records or cross-field collisions must never choose an
  // arbitrary owner. Existing unique formatted phone/email logins still work.
  return rows.length === 1 ? rows[0] : null;
}

async function checkIdentifierConflicts(conn, data, existing = null) {
  for (const field of ['username', 'email', 'phone', 'facebook_id']) {
    if (data[field] === undefined || data[field] === null || data[field] === '') continue;
    const value = String(data[field]).trim();
    const normalized = field === 'phone' ? value.replace(/[\s()-]/g, '') : field === 'email' ? value.toLowerCase() : value;
    const old = existing && String(existing[field] || '').trim();
    const oldNormalized = field === 'phone' ? old?.replace(/[\s()-]/g, '') : field === 'email' ? old?.toLowerCase() : old;
    if (existing && normalized === oldNormalized) continue;
    const phone = /^[\d+\s\-()]+$/.test(value) ? value.replace(/[\s\-()]/g, '') : null;
    const [rows] = await conn.execute(`SELECT id FROM users WHERE id <> ? AND
      (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) OR facebook_id = ? OR REGEXP_REPLACE(phone, '[[:space:]()-]', '', 'g') = ?) LIMIT 1`, [existing?.id || 0, value, value, value, phone]);
    if (rows.length) {
      const err = new ApiError('Login identifier is already taken', 409);
      err.code = '23505'; err.constraint = `uq_users_${field}`;
      throw err;
    }
  }
}

async function create({ full_name, username, email, phone, facebook_id, password_hash, role: requestedRole,
                        country_id, region_id, governorate_id, city_id, district_id,
                        latitude, longitude, address, is_active = 1, location_mode = 'mobile', fixed_address = null,
                        fixed_latitude = null, fixed_longitude = null, category_id, service_ids, any_category = false,
                        also_client = false, coverage = null }) {
  let role = requestedRole;
  let providerServices = {};
  const privateAddress = address === undefined ? undefined : accountAddress(address);
  if (role === 'provider') {
    if (!['fixed', 'mobile', 'both'].includes(location_mode) ||
        (fixed_address !== null && (typeof fixed_address !== 'string' || fixed_address.length > 255))) {
      throw new ApiError('Invalid provider service location', 400);
    }
    if (category_id !== undefined || service_ids !== undefined) {
      providerServices = await require('../utils/providerServices').validateProviderServices(
        any_category ? { service_ids, any_category: true } : { category_id, service_ids }, {}, { required: true });
    }
  }
  // Optional columns (added by later migrations) are skipped if the
  // host hasn't applied them yet — keeps registration working on
  // partially-migrated databases.
  const hasCountry = await tableHasColumn('users', 'country_id');
  const hasRegion  = await tableHasColumn('users', 'region_id');
  const hasGov     = await tableHasColumn('users', 'governorate_id');
  // AYK-383: an administration account is a requester on the site, with the admin mark.
  const hasAdminFlag = await tableHasColumn('users', 'is_admin');
  const makeAdmin = role === 'admin' && hasAdminFlag;
  if (makeAdmin) role = 'client';

  const cols = ['full_name', 'username', 'email', 'phone', 'facebook_id',
                'password_hash', 'role', 'city_id', 'district_id',
                'latitude', 'longitude', 'is_active'];
  const vals = [full_name, username || null, email || null, phone || null, facebook_id || null,
                password_hash, role, city_id || null, district_id || null,
                latitude ?? null, longitude ?? null, is_active === false || is_active === 0 ? 0 : 1];
  if (hasCountry) { cols.push('country_id'); vals.push(country_id || null); }
  if (hasRegion)  { cols.push('region_id'); vals.push(region_id || null); }
  if (hasGov)     { cols.push('governorate_id'); vals.push(governorate_id || null); }
  if (role === 'provider' && also_client) { cols.push('also_client'); vals.push(1); }
  if (makeAdmin) { cols.push('is_admin'); vals.push(1); }
  const placeholders = cols.map(() => '?').join(', ');

  return transaction(async (conn) => {
    await conn.execute('SELECT pg_advisory_xact_lock(731026002)');
    await checkIdentifierConflicts(conn, { username, email, phone, facebook_id });
    const [result] = await conn.execute(
      `INSERT INTO users (${cols.join(', ')}) VALUES (${placeholders})`,
      vals
    );
    const userId = result.insertId;

    if (role === 'provider') {
      // Public work details are supplied explicitly; private account GPS is
      // never copied into the provider's work address or coordinates.
      // The service venue point is the one the provider picked for it, never the account point.
      const venue = location_mode !== 'mobile' && fixed_latitude != null && fixed_longitude != null;
      await conn.execute(`INSERT INTO provider_profiles (user_id, location_mode, fixed_address, fixed_latitude, fixed_longitude, category_id, service_ids)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, location_mode, location_mode === 'mobile' ? null : (fixed_address?.trim() || null),
          venue ? fixed_latitude : null, venue ? fixed_longitude : null,
          providerServices.category_id ?? null, providerServices.service_ids ? JSON.stringify(providerServices.service_ids) : null]);
      if (coverage) await require('../utils/providerCoverage').saveCoverage((sql, params) => conn.execute(sql, params), userId, coverage);
    }
    if (role === 'client' || role === 'provider' || privateAddress !== undefined) {
      await conn.execute('INSERT INTO user_profiles (user_id, address) VALUES (?, ?)', [userId, privateAddress ?? null]);
    }
    return userId;
  });
}

async function update(id, data) {
  const privateAddress = data.address === undefined ? undefined : accountAddress(data.address);
  const allowed = ['full_name', 'phone', 'avatar', 'city_id', 'district_id', 'latitude', 'longitude'];
  for (const column of ['country_id', 'region_id', 'governorate_id', 'share_name', 'share_phone', 'share_whatsapp', 'allow_request_share', 'request_alerts', 'request_alerts_off', 'notify_while_away', 'interest_category_ids', 'whatsapp_number', 'marketing_opt_in', 'marketing_opt_in_at']) {
    if (await tableHasColumn('users', column)) allowed.push(column);
  }
  const fields = [];
  const values = [];
  for (const k of allowed) {
    if (data[k] !== undefined) {
      fields.push(`${k} = ?`);
      values.push(data[k]);
    }
  }
  if (!fields.length && privateAddress === undefined) return findById(id);
  await transaction(async conn => {
    await conn.execute('SELECT pg_advisory_xact_lock(731026002)');
    const [rows] = await conn.execute('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id]);
    const current = rows[0];
    if (!current) throw new ApiError('Account not found', 404);
    requireIdentifier({ ...current, phone: data.phone === undefined ? current.phone : data.phone });
    await checkIdentifierConflicts(conn, { phone: data.phone }, current);
    if (fields.length) await conn.execute(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
    if (privateAddress !== undefined) await saveAccountAddress(conn, id, privateAddress);
    await invalidateContactVerification(conn, current, { phone: data.phone });
  });
  return findById(id);
}

function requireIdentifier(user) {
  if (![user.username, user.email, user.phone, user.facebook_id].some(value => typeof value === 'string' && value.trim())) throw new ApiError('At least one login identifier is required', 400);
}

async function invalidateContactVerification(conn, current, data) {
  const changed = ['email', 'phone'].filter(key => data[key] !== undefined && String(data[key] || '') !== String(current[key] || ''));
  if (!changed.length) return;
  const methods = changed.flatMap(key => key === 'email' ? ['email'] : ['sms', 'whatsapp']);
  const placeholders = methods.map(() => '?').join(', ');
  await conn.execute(`DELETE FROM user_verifications WHERE user_id = ? AND method IN (${placeholders})`, [current.id, ...methods]);
  await conn.execute(`UPDATE verification_otps SET consumed_at = CURRENT_TIMESTAMP WHERE user_id = ? AND method IN (${placeholders}) AND consumed_at IS NULL`, [current.id, ...methods]);
  await conn.execute(`UPDATE users SET ${changed.map(key => `${key}_verified_at = NULL`).join(', ')},
    is_verified = CASE WHEN EXISTS (SELECT 1 FROM verification_requests vr WHERE vr.user_id = users.id AND vr.status = 'approved')
      OR EXISTS (SELECT 1 FROM user_verifications uv WHERE uv.user_id = users.id AND uv.status = 'verified' AND (uv.expires_at IS NULL OR uv.expires_at > CURRENT_TIMESTAMP)) THEN 1 ELSE 0 END WHERE id = ?`, [current.id]);
}

async function updatePassword(id, password_hash, expectedHash) {
  const result = await query(`UPDATE users SET password_hash = ?, must_change_password = 0, auth_version = auth_version + 1 WHERE id = ?${expectedHash ? ' AND password_hash = ?' : ''}`, [password_hash, id, ...(expectedHash ? [expectedHash] : [])]);
  return result.affectedRows === 1;
}

async function completeLogin(id, expectedHash) {
  return transaction(async conn => {
    const [rows] = await conn.execute('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id]);
    const user = rows[0];
    if (!user || user.password_hash !== expectedHash) return null;
    if (user.is_active && !user.is_blocked) await conn.execute('UPDATE users SET is_online = 1, last_seen_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
    return user;
  });
}

// AYK-208: wrong-password counter; an account with a phone locks after 5 and unlocks by an SMS reset.
const LOGIN_LOCK_AFTER = 5;
async function recordFailedLogin(user) {
  await query(`UPDATE users SET failed_logins = failed_logins + 1, login_locked_at = CASE WHEN failed_logins + 1 >= ? AND phone IS NOT NULL AND phone <> '' THEN COALESCE(login_locked_at, CURRENT_TIMESTAMP) ELSE login_locked_at END WHERE id = ?`, [LOGIN_LOCK_AFTER, user.id]);
  const row = await queryOne('SELECT login_locked_at FROM users WHERE id = ?', [user.id]);
  return Boolean(row?.login_locked_at);
}
async function clearFailedLogins(id) {
  await query('UPDATE users SET failed_logins = 0, login_locked_at = NULL WHERE id = ? AND (failed_logins <> 0 OR login_locked_at IS NOT NULL)', [id]);
}

async function revokeSessions(id) {
  await query('UPDATE users SET auth_version = auth_version + 1 WHERE id = ?', [id]);
}

// Signing out of one area (AYK-151): ends that area's sessions only ("site" or "admin").
async function endAreaSessions(id, scope) {
  if (!(await tableHasColumn('users', 'admin_session_version'))) return revokeSessions(id);
  const column = scope === 'admin' ? 'admin_session_version' : 'site_session_version';
  await query(`UPDATE users SET ${column} = ${column} + 1 WHERE id = ?`, [id]);
}

// The current version of an area's sessions, signed into its new tokens.
async function areaSessionVersion(id, scope) {
  if (!(await tableHasColumn('users', 'admin_session_version'))) return 0;
  const column = scope === 'admin' ? 'admin_session_version' : 'site_session_version';
  const row = await queryOne(`SELECT ${column} AS version FROM users WHERE id = ?`, [id]);
  return Number(row?.version || 0);
}

async function lockedAdminMutation(id, actor, callback) {
  if (!actor) throw new ApiError('Forbidden', 403);
  return transaction(async conn => {
    // Every admin identity/permission mutation shares this lock so concurrent
    // requests cannot disable the last usable super administrator.
    await conn.execute('SELECT pg_advisory_xact_lock(731026001)');
    await conn.execute('SELECT pg_advisory_xact_lock(731026002)');
    const [actors] = await conn.execute('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [actor.id]);
    const currentActor = hydrateAdmin(actors[0]);
    // AYK-383: the acting administrator acts as the administration (its site role stays apart).
    if (currentActor && Number(currentActor.is_admin) === 1 && currentActor.role !== 'admin') { currentActor.site_role = currentActor.role; currentActor.role = 'admin'; }
    if (!currentActor || !currentActor.is_active || currentActor.is_blocked) throw new ApiError('Forbidden', 403);
    const [targets] = await conn.execute('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id]);
    const target = targets[0];
    if (!target) return null;
    return callback(conn, currentActor, target);
  });
}

async function protectLastSuper(conn, target, losesAccess) {
  if (!losesAccess || !isAdminRow(target) || !target.is_super_admin || !target.is_active || target.is_blocked) return;
  const [rows] = await conn.execute(`SELECT COUNT(*) AS total FROM users WHERE (role = 'admin'${await tableHasColumn('users', 'is_admin') ? ' OR is_admin = 1' : ''}) AND is_super_admin = 1 AND is_active = 1 AND is_blocked = 0 AND deleted_at IS NULL AND id <> ?`, [target.id]);
  if (Number(rows[0].total) === 0) throw new ApiError('At least one active super administrator must remain', 400);
}

async function adminUpdate(id, data, actor) {
  const privateAddress = data.address === undefined ? undefined : accountAddress(data.address);
  const allowed = ['full_name', 'username', 'email', 'phone', 'facebook_id', 'role', 'avatar', 'city_id', 'district_id', 'latitude', 'longitude', 'is_active', 'is_blocked', 'is_verified'];
  for (const column of ['country_id', 'region_id', 'governorate_id']) {
    if (await tableHasColumn('users', column)) allowed.push(column);
  }
  const fields = [];
  const values = [];
  for (const k of allowed) {
    if (data[k] !== undefined) {
      fields.push(`${k} = ?`);
      values.push(data[k]);
    }
  }
  if (data.password_hash) {
    fields.push('password_hash = ?');
    values.push(data.password_hash);
  }
  // AYK-383: the admin mark is apart from the site role. «admin» as a role (older pages) gives the
  // mark and keeps the person's site role; is_admin 0/1 sets the mark; client/provider is the site role.
  const hasAdminFlag = await tableHasColumn('users', 'is_admin');
  let wantAdmin;
  if (data.is_admin !== undefined) wantAdmin = data.is_admin === true || Number(data.is_admin) === 1;
  if (data.role === 'admin' && hasAdminFlag) {
    wantAdmin = true;
    const i = fields.findIndex(f => f === 'role = ?');
    if (i >= 0) { fields.splice(i, 1); values.splice(i, 1); }
  }
  const updatedId = await lockedAdminMutation(id, actor, async (conn, currentActor, target) => {
    if (!hasPermission(currentActor, 'users.manage')) throw new ApiError('Forbidden', 403);
    if ((isAdminRow(target) || data.role === 'admin' || wantAdmin !== undefined) && !canManageAdmin(currentActor, target)) throw new ApiError('Forbidden', 403);
    if (data.is_verified !== undefined && data.is_verified !== target.is_verified && !hasPermission(currentActor, 'verifications.review')) throw new ApiError('Forbidden', 403);
    requireIdentifier({ ...target, ...data });
    await checkIdentifierConflicts(conn, data, target);
    const losesAdmin = hasAdminFlag ? wantAdmin === false && isAdminRow(target) : data.role !== undefined && data.role !== 'admin';
    await protectLastSuper(conn, target, data.is_active === 0 || data.is_blocked === 1 || losesAdmin);
    if (hasAdminFlag && wantAdmin !== undefined && wantAdmin !== isAdminRow(target)) {
      fields.push(`is_admin = ${wantAdmin ? 1 : 0}`, 'auth_version = auth_version + 1');
      if (!wantAdmin) fields.push('is_super_admin = 0', "permissions = '[]'");
      if (target.role === 'admin' && !fields.includes('role = ?')) fields.push("role = 'client'");
    }
    const siteRoleChange = data.role !== undefined && data.role !== 'admin' && data.role !== target.role;
    if (siteRoleChange || (!hasAdminFlag && data.role !== undefined && data.role !== target.role)) {
      if (!hasAdminFlag) fields.push('is_super_admin = 0', "permissions = '[]'");
      if (data.role === 'provider') await conn.execute('INSERT INTO provider_profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [id]);
      if (data.role === 'client') await conn.execute('INSERT INTO user_profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [id]);
    }
    if (fields.length) {
      if (['password_hash', 'role', 'is_active', 'is_blocked', 'email', 'phone', 'username', 'facebook_id'].some(key => data[key] !== undefined) && !fields.includes('auth_version = auth_version + 1')) fields.push('auth_version = auth_version + 1');
      await conn.execute(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
      await invalidateContactVerification(conn, target, data);
    }
    if (privateAddress !== undefined) await saveAccountAddress(conn, id, privateAddress);
    return target.id;
  });
  return updatedId ? findById(updatedId) : null;
}

// AYK-504: hide an account from everything other people see, or show it again. Its owner can still use it.
async function setHidden(id, hidden, actor) {
  const row = await queryOne('SELECT id FROM users WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) return null;
  await query(`UPDATE users SET hidden_at = ${hidden ? 'COALESCE(hidden_at, CURRENT_TIMESTAMP)' : 'NULL'} WHERE id = ?`, [id]);
  await query(`INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description) VALUES (?, ?, 'user', ?, ?)`,
    [actor?.id || null, hidden ? 'admin.user.hide' : 'admin.user.show', id, null]).catch(() => {});
  return queryOne('SELECT id, hidden_at FROM users WHERE id = ?', [id]);
}

async function setBlocked(id, isBlocked, actor) {
  return adminUpdate(id, { is_blocked: isBlocked ? 1 : 0 }, actor);
}

async function saveAccountAddress(conn, id, address) {
  await conn.execute(`INSERT INTO user_profiles (user_id, address) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET address = EXCLUDED.address`, [id, address]);
}

// The caller holds the user's row lock. Request creation uses the same
// transaction for its snapshot and an explicitly requested default update.
async function saveAccountLocation(conn, id, location) {
  const allowed = ['city_id', 'district_id', 'latitude', 'longitude'];
  const [columns] = await conn.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'users'
      AND column_name IN ('country_id', 'region_id', 'governorate_id')`);
  allowed.push(...columns.map(column => column.column_name));
  const fields = allowed.filter(key => location[key] !== undefined);
  if (fields.length) await conn.execute(`UPDATE users SET ${fields.map(key => `${key} = ?`).join(', ')} WHERE id = ?`, [...fields.map(key => location[key]), id]);
  if (location.address !== undefined) await saveAccountAddress(conn, id, accountAddress(location.address));
}

async function softDelete(id, actor) {
  return lockedAdminMutation(id, actor, async (conn, currentActor, target) => {
    if (!hasPermission(currentActor, 'users.manage') || (isAdminRow(target) && !canManageAdmin(currentActor, target))) throw new ApiError('Forbidden', 403);
    await protectLastSuper(conn, target, true);
    // The sign-in names go free with the account (AYK-238), like a user's own deletion: the same
    // username, phone or email can make a new account later.
    await conn.execute(`UPDATE users SET deleted_at = CURRENT_TIMESTAMP, auth_version = auth_version + 1,
      username = NULL, email = NULL, phone = NULL, facebook_id = NULL WHERE id = ?`, [id]);
    return target.id;
  });
}

async function updateAdminPermissions(id, data, actor) {
  return lockedAdminMutation(id, actor, async (conn, currentActor, target) => {
    if (!isAdminRow(target) || !canManageAdmin(currentActor, target)) throw new ApiError('Forbidden', 403);
    const wantSuper = data.is_super_admin === undefined ? !!target.is_super_admin : (data.is_super_admin === true || data.is_super_admin === 1);
    if (wantSuper && !currentActor.is_super_admin) throw new ApiError('Forbidden', 403);
    let existing = target.permissions;
    if (typeof existing === 'string') { try { existing = JSON.parse(existing); } catch (_) { existing = []; } }
    const clean = sanitizePermissions(data.permissions === undefined ? existing : data.permissions);
    if (!currentActor.is_super_admin && clean.some(grant => !grantCovers(currentActor.permission_grants || currentActor.permissions, grant))) throw new ApiError('Forbidden', 403);
    await protectLastSuper(conn, target, !wantSuper);
    await conn.execute('UPDATE users SET is_super_admin = ?, permissions = ?, auth_version = auth_version + 1 WHERE id = ?', [wantSuper ? 1 : 0, JSON.stringify(clean), id]);
    return { id: target.id, is_super_admin: wantSuper ? 1 : 0, permissions: clean };
  });
}

// The account was seen just now (an open connection); no change to online/offline.
async function touchSeen(id) {
  await query('UPDATE users SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
}

async function setOnline(id, isOnline) {
  await query(
    'UPDATE users SET is_online = ?, last_seen_at = CURRENT_TIMESTAMP WHERE id = ?',
    [isOnline ? 1 : 0, id]
  );
}

async function listPaginated({ role, search, visibility, page = 1, limit = 20 }) {
  const offset = (page - 1) * limit;
  const where = ['u.deleted_at IS NULL'];
  const params = [];
  // AYK-504: accounts the administration hid (they vanish from everything other people see).
  if (visibility === 'hidden') where.push('u.hidden_at IS NOT NULL');
  else if (visibility === 'shown') where.push('u.hidden_at IS NULL');
  // AYK-383: «admin» lists the accounts with the admin mark; the others are site roles.
  const hasAdminFlag = await tableHasColumn('users', 'is_admin');
  if (role === 'admin' && hasAdminFlag) where.push("(u.is_admin = 1 OR u.role = 'admin')");
  else if (role) { where.push('u.role = ?'); params.push(role); }
  // AYK-452 (the owner: «البحث في المستخدمين لا يعمل»): it matched the exact letter case only, and
  // not the account number, the user name, Arabic letter forms or a phone typed as +966 / ٠٥…
  if (search && String(search).trim()) {
    const arabicDigits = value => value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
    const text = arabicDigits(String(search).trim()).slice(0, 100);
    // AYK-566: the site's one way to search (utils/searchFold.js).
    const { foldSql: fold, foldText, likeEscape } = require('../utils/searchFold');
    const folded = likeEscape(foldText(text));
    const digits = text.replace(/\D/g, '').replace(/^(00)?966/, '0');
    const parts = [`${fold('u.full_name')} LIKE ?`, `${fold('u.email')} LIKE ?`, `${fold('u.username')} LIKE ?`, `${fold("to_jsonb(u)->>'referral_code'")} = ?`];
    params.push(`%${folded}%`, `%${folded}%`, `%${folded}%`, foldText(text));
    if (/^\d{1,9}$/.test(text)) { parts.push('u.id = ?'); params.push(Number(text)); }
    if (digits.length >= 3) { parts.push(`regexp_replace(COALESCE(u.phone, ''), '\\D', '', 'g') LIKE ?`); params.push(`%${digits.replace(/^0/, '')}%`); }
    where.push(`(${parts.join(' OR ')})`);
  }
  const whereSql = where.join(' AND ');

  const items = await query(
    `SELECT ${SELECT_FIELDS}, u.hidden_at, u.is_super_admin, u.permissions${hasAdminFlag ? ', u.is_admin' : ''}, c.name_ar AS city_name, c.name_en AS city_name_en
     FROM users u LEFT JOIN cities c ON u.city_id = c.id
     WHERE ${whereSql}
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT ? OFFSET ?`,
    [...params, Number(limit), Number(offset)]
  );
  const [{ total }] = await query(
    `SELECT COUNT(*) AS total FROM users u WHERE ${whereSql}`,
    params
  );
  // AYK-358: an administration account with no section cannot enter; the list says so.
  for (const row of items) {
    if (isAdminRow(row)) {
      row.is_admin = 1;
      if (row.role === 'admin') row.role = 'client';
      let perms = row.permissions;
      if (typeof perms === 'string') { try { perms = JSON.parse(perms); } catch (_) { perms = []; } }
      row.admin_sections = Number(row.is_super_admin) === 1 ? -1 : expandPermissions(perms).length;
    }
    else row.is_admin = 0;
    delete row.permissions; delete row.is_super_admin;
  }
  // AYK-549: what each provider does (the professions), and what they asked for that waits for approval.
  const summary = await require('../services/providerProfessions').summaries(items.filter(row => row.role === 'provider' || Number(row.also_client) === 1).map(row => row.id)).catch(() => ({}));
  for (const row of items) row.professions = summary[row.id] || (row.role === 'provider' ? { professions: [], pending: [] } : null);
  return { items, total };
}

async function getProviderProfile(userId) {
  const row = await queryOne(
    `SELECT pp.*, u.full_name, u.email, u.phone, u.avatar, u.is_verified, CASE WHEN u.is_online = 1 OR u.last_seen_at > CURRENT_TIMESTAMP - INTERVAL '2 minutes' THEN 1 ELSE 0 END AS is_online, u.last_seen_at, ${require('../utils/providerAvailability').ALERTS_OK_SQL},
            c.name_ar AS city_name, c.name_en AS city_name_en,
            d.name_ar AS district_name, d.name_en AS district_name_en,
            EXISTS (SELECT 1 FROM provider_badges pb WHERE pb.user_id = pp.user_id AND pb.badge_type = 'trusted' AND pb.status = 'active' AND pb.ends_at > CURRENT_TIMESTAMP AND ${ProviderBadge.verifiedPaymentSql('pb')}) AS is_trusted,
            EXISTS (SELECT 1 FROM provider_badges pb WHERE pb.user_id = pp.user_id AND pb.badge_type = 'featured' AND pb.status = 'active' AND pb.ends_at > CURRENT_TIMESTAMP AND ${ProviderBadge.verifiedPaymentSql('pb')}) AS is_featured_badge,
            EXISTS (SELECT 1 FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id WHERE s.user_id = pp.user_id AND p.is_featured = 1 AND ${Subscription.validEntitlementSql('s', 'p')}) AS is_featured
     FROM provider_profiles pp
     JOIN users u ON pp.user_id = u.id
     LEFT JOIN cities c ON u.city_id = c.id
     LEFT JOIN districts d ON u.district_id = d.id
     WHERE pp.user_id = ? AND u.role = 'provider' AND u.deleted_at IS NULL`,
    [userId]
  );
  if (row) {
    row.badge_trusted_active = row.is_trusted ? 1 : 0;
    row.badge_featured_active = row.is_featured_badge ? 1 : 0;
    row.is_featured = row.is_featured ? 1 : 0;
    row.coverage_districts = await require('../utils/providerCoverage').coverageDistricts(userId);
    row.availability = require('../utils/providerAvailability').availability(row);
    // The provider's professions, for the "My work" panel (AYK-040).
    const serviceIds = parseIdList(row.service_ids);
    const fromServices = serviceIds.length
      ? await query(`SELECT DISTINCT category_id FROM services WHERE id IN (${serviceIds.map(() => '?').join(', ')})`, serviceIds) : [];
    row.category_ids = [...new Set([row.category_id, ...fromServices.map(item => item.category_id)]
      .filter(id => id !== null && id !== undefined).map(Number))];
  }
  return row;
}

async function updateProviderProfile(userId, data) {
  const allowed = ['business_name', 'bio', 'experience_years', 'category_id',
                   'service_radius_km', 'hourly_rate', 'cover_image',
                   'location_mode', 'fixed_latitude', 'fixed_longitude', 'fixed_address',
                   'show_location_on_map', 'show_phone', 'whatsapp', 'show_whatsapp', ...require('../utils/providerAvailability').AVAILABILITY_FIELDS];
  const fields = [];
  const values = [];
  for (const k of allowed) {
    if (data[k] !== undefined) {
      fields.push(`${k} = ?`);
      values.push(data[k]);
    }
  }
  if (data.service_ids !== undefined) {
    fields.push('service_ids = ?');
    values.push(JSON.stringify(data.service_ids));
  }
  if (data.gallery !== undefined) {
    fields.push('gallery = ?');
    values.push(JSON.stringify(data.gallery));
  }
  if (!fields.length) return getProviderProfile(userId);
  values.push(userId);
  await query(`UPDATE provider_profiles SET ${fields.join(', ')} WHERE user_id = ?`, values);
  return getProviderProfile(userId);
}

module.exports = {
  recordFailedLogin, clearFailedLogins, LOGIN_LOCK_AFTER,
  findById, findByIdRaw, findByEmail, findByPhone, findByUsername, findByFacebookId, findByIdentifier, cleanIdentifier, phoneForms,
  create, update, updatePassword, revokeSessions, endAreaSessions, areaSessionVersion, updateAdminPermissions, completeLogin,
  softDelete, setBlocked, setHidden, setOnline, touchSeen, listPaginated, adminUpdate,
  getProviderProfile, updateProviderProfile,
  saveAccountLocation,
};
