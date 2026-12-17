const { query } = require('../config/database');

// AYK-549 (the owner: «وين المهنة؟ كيف سجل مقدم خدمة بدون مهنة؟ وفي بيانات المستخدم ما فيه مهنة»). What a provider does, for the
// administration: the professions (and, in the details, the services under each) that the account offers, and the professions the
// person asked for that are still waiting for approval («لم أجد المهنة المناسبة لي»).
const ids = value => {
  let list = value;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch (_) { list = []; } }
  return Array.isArray(list) ? list.map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
};
const marks = list => list.map(() => '?').join(', ');

// For a page of accounts: { [userId]: { professions: [{ id, name }], pending: [name] } } (accounts that are not providers get nothing).
async function summaries(userIds) {
  const result = {};
  const wanted = [...new Set(userIds.map(Number).filter(n => n > 0))];
  if (!wanted.length) return result;
  const profiles = await query(`SELECT user_id, category_id, service_ids FROM provider_profiles WHERE user_id IN (${marks(wanted)})`, wanted);
  const serviceIds = [...new Set(profiles.flatMap(p => ids(p.service_ids)))];
  const services = serviceIds.length ? await query(`SELECT id, category_id FROM services WHERE id IN (${marks(serviceIds)})`, serviceIds) : [];
  const categoryOfService = new Map(services.map(s => [Number(s.id), Number(s.category_id)]));
  const categoryIds = [...new Set([...profiles.map(p => Number(p.category_id)).filter(Boolean), ...categoryOfService.values()])];
  const categories = categoryIds.length ? await query(`SELECT id, name_ar FROM categories WHERE id IN (${marks(categoryIds)})`, categoryIds) : [];
  const nameOf = new Map(categories.map(c => [Number(c.id), c.name_ar]));
  for (const profile of profiles) {
    const own = new Set(ids(profile.service_ids).map(id => categoryOfService.get(id)).filter(Boolean));
    if (Number(profile.category_id)) own.add(Number(profile.category_id));
    result[profile.user_id] = { professions: [...own].filter(id => nameOf.has(id)).map(id => ({ id, name: nameOf.get(id) })), pending: [] };
  }
  const pending = await query(`SELECT user_id, name FROM profession_suggestions WHERE status = 'pending' AND user_id IN (${marks(wanted)}) ORDER BY id`, wanted);
  for (const row of pending) (result[row.user_id] ||= { professions: [], pending: [] }).pending.push(row.name);
  return result;
}

// One account in full: each profession with the services the account offers under it.
async function details(userId, lang = 'ar') {
  const profile = (await query('SELECT * FROM provider_profiles WHERE user_id = ?', [userId]))[0] || null;
  const serviceIds = profile ? ids(profile.service_ids) : [];
  const services = serviceIds.length ? await query(`SELECT s.id, s.name_ar, s.category_id, c.name_ar AS category_name FROM services s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.id IN (${marks(serviceIds)}) ORDER BY c.name_ar, s.name_ar`, serviceIds) : [];
  const groups = new Map();
  for (const s of services) {
    const key = Number(s.category_id) || 0;
    if (!groups.has(key)) groups.set(key, { id: key || null, name: s.category_name || require('../utils/i18n').translate(lang, 'no_profession'), services: [] });
    groups.get(key).services.push({ id: s.id, name: s.name_ar });
  }
  if (profile && Number(profile.category_id) && !groups.has(Number(profile.category_id))) {
    const row = (await query('SELECT id, name_ar FROM categories WHERE id = ?', [profile.category_id]))[0];
    if (row) groups.set(Number(row.id), { id: row.id, name: row.name_ar, services: [] });
  }
  const suggestions = await query('SELECT name, status, created_at FROM profession_suggestions WHERE user_id = ? ORDER BY id DESC LIMIT 10', [userId]);
  return { profile, professions: [...groups.values()], suggestions };
}

// The professions an account offers, with their names in every language, for the provider's public page (AYK-555).
async function publicList(userId) {
  const profile = (await query('SELECT category_id, service_ids FROM provider_profiles WHERE user_id = ?', [userId]))[0];
  if (!profile) return [];
  const serviceIds = ids(profile.service_ids);
  const services = serviceIds.length ? await query(`SELECT category_id FROM services WHERE id IN (${marks(serviceIds)})`, serviceIds) : [];
  const wanted = [...new Set([...services.map(s => Number(s.category_id)), Number(profile.category_id)].filter(n => n > 0))];
  if (!wanted.length) return [];
  return query(`SELECT id, name_ar, name_en, name_translations FROM categories WHERE id IN (${marks(wanted)}) AND deleted_at IS NULL ORDER BY name_ar`, wanted);
}

module.exports = { summaries, details, publicList };
