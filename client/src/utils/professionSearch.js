import { foldSearch, matchesSearch, searchWords } from './searchText.js';

// AYK-576 (the owner: «ابي بحث بالرئيسية بالمهن و الكتابة»): the professions that answer what was typed, in any of
// the site's languages, by the profession's own name or the name of one of its services («تسليك مجاري» → سباكة).
// The words are compared the site's one way (ة/ه، أ/ا، ي/ى…, AYK-566). The best first: the name starts with what was
// typed, then the name holds it, then one of its services does.
const names = row => [row?.name_ar, row?.name_en, row?.name, ...Object.values(row?.name_translations || {})].filter(Boolean).map(String);

export function findProfessions(query, categories = [], services = []) {
  const typed = foldSearch(query);
  // AYK-580: one letter (or one letter repeated, «زززز» folds to «ز») is not a search: it matched almost everything.
  if (typed.replace(/\s/g, '').length < 2) return [];
  const words = searchWords(query);
  if (!words.length) return [];
  const byCategory = new Map();
  for (const service of services) {
    const id = Number(service.category_id);
    if (!byCategory.has(id)) byCategory.set(id, []);
    byCategory.get(id).push(...names(service));
  }
  const ranked = [];
  for (const category of categories) {
    const own = names(category);
    let rank = null;
    if (own.some(name => foldSearch(name).startsWith(typed))) rank = 0;
    else if (matchesSearch(words, ...own)) rank = 1;
    else if (matchesSearch(words, ...(byCategory.get(Number(category.id)) || []))) rank = 2;
    if (rank !== null) ranked.push({ category, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank || Number(a.category.sort_order || 0) - Number(b.category.sort_order || 0)).map(row => row.category);
}
