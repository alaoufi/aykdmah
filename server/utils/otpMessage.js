// AYK-520/521 (the owner: «رمز التحقق الخاص بك هو … لا تشارك الرمز مع شخص آخر»، ثم «تضاف لنصوص الموقع»): the one text of the SMS that
// carries a verification code. Its words live in the site's texts (the key auth.sms_otp in the locale files, in the 11 languages), so the
// administration can edit them from the texts page; the server keeps the same defaults (MESSAGES.sms_otp) and uses an edited text for the
// recipient's language when there is one. An edited text without {{code}} is ignored: it would send a message with no code.
const { query } = require('../config/database');
const { translate, SUPPORTED, DEFAULT_LANG } = require('./i18n');

const TEXT_KEY = 'auth.sms_otp';

async function editedText(lang) {
  const row = (await query('SELECT text_value FROM ui_text_overrides WHERE lang = ? AND text_key = ? LIMIT 1', [lang, TEXT_KEY]).catch(() => []))[0];
  const value = row?.text_value;
  return typeof value === 'string' && /{{\s*code\s*}}/.test(value) ? value : null;
}

// loadEdited is replaceable only so that a test needs no database.
async function otpSmsText(code, lang = DEFAULT_LANG, { loadEdited = editedText } = {}) {
  const language = SUPPORTED.includes(lang) ? lang : DEFAULT_LANG;
  const edited = await loadEdited(language);
  if (edited) return edited.replace(/{{\s*code\s*}}/g, () => String(code));
  return translate(language, 'sms_otp', { code });
}

module.exports = { otpSmsText, TEXT_KEY };
