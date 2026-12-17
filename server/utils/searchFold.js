// AYK-492, AYK-566 (the owner: «محرك البحث … فعال وقوي، تجاوز المتشابهة مثل ة/ه، أ/ا/آ/إ، ي/ى وهكذا»): ONE way to
// search names, words and numbers on the server, in JavaScript (foldText) and in SQL (foldSql), with the same rules
// as the site's own search (client/src/utils/searchText.js — a test keeps the three identical):
//   أ إ آ ٱ = ا     ة = ه     ى ی = ي     ک = ك     ھ ہ = ه
//   the short vowels (تشكيل) and the stretching line (ـ) are ignored
//   the hamza in all its seats (ء ؤ ئ) is ignored: «مسؤول» = «مسئول» = «مسوول», «كهربا» finds «كهرباء» and «كهربائي»
//   a letter typed twice in a row counts once: «كهربايي» = «كهربائي», «ممتااز» = «ممتاز» (digits are kept as typed)
//   ٠١٢… and ۰۱۲… = 012…     capital = small
// A phone is compared by its digits whatever way it was typed (+966…, 00966…, Arabic digits).
const FROM = 'أإآٱةىیکھہ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const TO = 'ااااهييكهه01234567890123456789';
// Deleted in SQL: every character of translate()'s «from» beyond the length of «to».
const DROPPED = Array.from({ length: 0x065F - 0x064B + 1 }, (_, i) => String.fromCharCode(0x064B + i)).join('') + '\u0670\u0640\u0621\u0624\u0626';
const MAP = Object.fromEntries(Array.from(FROM).map((ch, i) => [ch, TO[i]]));
const latinDigits = text => String(text).replace(/[٠-٩۰-۹]/g, ch => MAP[ch]);
const foldSql = column => `regexp_replace(translate(lower(COALESCE(${column}, '')), '${FROM}${DROPPED}', '${TO}'), '([^0-9])\\1+', '\\1', 'g')`;
const foldText = text => String(text ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640\u0621\u0624\u0626]/g, '')
  .replace(/[أإآٱةىیکھہ٠-٩۰-۹]/g, ch => MAP[ch])
  .replace(/([^0-9])\1+/g, '$1');
// The digits to look for in a phone number (without the country code or the leading zero); null when too short.
const phoneDigits = text => {
  const digits = latinDigits(text).replace(/\D/g, '').replace(/^(00)?966/, '').replace(/^0/, '');
  return digits.length >= 3 ? digits : null;
};
const likeEscape = text => String(text).replace(/[\\%_]/g, ch => `\\${ch}`);
// The words typed, each as the forms to look for: «الكهرباء» also finds «كهرباء» (the «ال» is optional).
const searchWords = text => foldText(text).split(/\s+/).filter(Boolean)
  .map(word => (word.length >= 5 && word.startsWith('ال') ? [word, word.slice(2)] : [word]));
// `(col1-or-col2 has word1) AND (… has word2)` for free text over several columns: every typed word must be found,
// in any order and in any of the columns. Returns null when nothing was typed.
function wordsCondition(text, columns) {
  const words = searchWords(text).slice(0, 8);
  if (!words.length || !columns.length) return null;
  const params = [];
  const sql = words.map(forms => `(${forms.map(form => columns.map((column) => { params.push(`%${likeEscape(form)}%`); return `${foldSql(column)} LIKE ?`; }).join(' OR ')).join(' OR ')})`).join(' AND ');
  return { sql: `(${sql})`, params };
}
// A ready `(… OR …)` condition and its parameters for the given text columns, phone column and exact-code column.
function searchCondition(text, { columns = [], phone = null, exact = null, extra = '' } = {}) {
  const parts = [];
  const params = [];
  const words = wordsCondition(text, columns);
  if (words) { parts.push(words.sql); params.push(...words.params); }
  const digits = phone ? phoneDigits(text) : null;
  if (digits) { parts.push(`regexp_replace(COALESCE(${phone}, ''), '\\D', '', 'g') LIKE ?`); params.push(`%${digits}%`); }
  if (exact) { parts.push(`${foldSql(exact)} = ?`); params.push(foldText(text).trim()); }
  if (extra) parts.push(extra);
  if (!parts.length) { const folded = `%${likeEscape(foldText(text))}%`; columns.forEach((column) => { parts.push(`${foldSql(column)} LIKE ?`); params.push(folded); }); }
  return { sql: `(${parts.join(' OR ')})`, params };
}
module.exports = { foldSql, foldText, phoneDigits, searchCondition, wordsCondition, searchWords, likeEscape };
