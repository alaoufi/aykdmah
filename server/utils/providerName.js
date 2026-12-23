// A provider's name (AYK-555, the owner: «فصل الاسم عن المهنة»). The name people see is the person's own name; «اسم النشاط» (business_name) is no
// longer asked for, because it was where many wrote their profession. An old business name still stands in only for an account that has no real
// name yet (the automatic «عضو …»).
const AUTO_NAME = /^عضو(\s|$)/;

function providerName(row) {
  const name = String(row?.full_name || '').trim();
  const business = String(row?.business_name || '').trim();
  return !name || AUTO_NAME.test(name) ? (business || name) : name;
}

module.exports = { providerName, AUTO_NAME };
