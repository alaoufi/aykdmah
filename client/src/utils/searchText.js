// AYK-566 (the owner: «محرك البحث … فعال وقوي، تجاوز المتشابهة مثل ة/ه، أ/ا/آ/إ، ي/ى وهكذا»): ONE way to compare
// what a person typed with the site's words, used by every search box. The server has the same rules in
// server/utils/searchFold.js (a test keeps the two identical). What counts as the same:
//   أ إ آ ٱ = ا     ة = ه     ى ی = ي     ک = ك     ھ ہ = ه
//   the short vowels (تشكيل) and the stretching line (ـ) are ignored
//   the hamza in all its seats (ء ؤ ئ) is ignored: «مسؤول» = «مسئول» = «مسوول», «كهربا» finds «كهرباء» and «كهربائي»
//   a letter typed twice in a row counts once: «كهربايي» = «كهربائي», «ممتااز» = «ممتاز» (digits are kept as typed)
//   ٠١٢… and ۰۱۲… = 012…     capital = small     any run of spaces = one space
const DIACRITICS = /[\u064B-\u065F\u0670\u0640\u0621\u0624\u0626]/g;
const DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const SAME = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ى': 'ي', 'ی': 'ي', 'ک': 'ك', 'ھ': 'ه', 'ہ': 'ه' };

export function foldSearch(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(DIACRITICS, '')
    .replace(/[أإآٱةىیکھہ]/g, ch => SAME[ch])
    .replace(/[٠-٩۰-۹]/g, ch => String(DIGITS.indexOf(ch) % 10))
    .replace(/([^0-9])\1+/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

// The words typed, each as the forms to look for: «الكهرباء» also finds «كهرباء» (the «ال» is optional).
export function searchWords(query) {
  return foldSearch(query).split(' ').filter(Boolean)
    .map(word => (word.length >= 5 && word.startsWith('ال') ? [word, word.slice(2)] : [word]));
}

// True when every typed word is found somewhere in the given texts (any order). An empty search matches everything.
export function matchesSearch(query, ...texts) {
  const words = Array.isArray(query) ? query : searchWords(query);
  if (!words.length) return true;
  const haystack = foldSearch(texts.flat(Infinity).filter(text => text != null && text !== '').join(' '));
  return words.every(forms => forms.some(form => haystack.includes(form)));
}
