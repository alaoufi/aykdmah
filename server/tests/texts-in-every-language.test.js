// AYK-564 (the owner: «كل كلمة أو جملة أيًّا كان موقعها تضاف للنصوص وتترجم لكل اللغات»): the notices and refusals
// that were written in Arabic only inside the code now come from the server texts, in every language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { translate, SUPPORTED, builtInTexts } = require('../utils/i18n');

const KEYS = ['notif_referral_reward_title', 'notif_referral_reward_body', 'notif_commission_title', 'notif_commission_body',
  'notif_withdrawal_paid_title', 'notif_withdrawal_paid_body', 'notif_withdrawal_rejected_title', 'notif_withdrawal_rejected_body',
  'notif_gift_subscription_title', 'notif_gift_subscription_body', 'notif_someone', 'notif_cash_payout_title', 'notif_cash_payout_body',
  'notif_subscription_thanks', 'notif_payment_paid_body', 'notif_payment_test_body', 'notif_ad_fee_waived_title',
  'notif_ad_note_financial_title', 'notif_ad_note_administrative_title', 'notif_ad_note_legal_title',
  'offer_data_invalid', 'offer_request_closed', 'offer_own_request', 'offer_provider_unavailable', 'offer_duplicate',
  'offer_quota_unavailable', 'offer_quota_reached', 'offer_request_full', 'offer_accept_unavailable', 'offer_accept_own',
  'offer_status_invalid', 'generic_error', 'item_not_found', 'unauthorized', 'chat_rate_limited', 'payment_unavailable',
  'system_not_ready', 'email_otp_subject', 'email_otp_intro', 'email_otp_valid', 'default_request_title', 'no_profession'];
const parts = text => (text.match(/\{\{\w+\}\}/g) || []).sort().join();

test('every moved text exists in all eleven languages, with the same {{values}}', () => {
  for (const key of KEYS) {
    const arabic = translate('ar', key);
    assert.notEqual(arabic, key, `${key} is missing`);
    for (const lang of SUPPORTED) {
      const text = builtInTexts(lang)[`server.${key}`];
      assert.ok(text && text.trim(), `${key} has no ${lang} text`);
      assert.equal(parts(text), parts(arabic), `${key} (${lang}) keeps the same values`);
      if (lang !== 'ar' && lang !== 'ur') assert.ok(!/[\u0600-\u06FF]/.test(text), `${key} (${lang}) is not left in Arabic`);
    }
  }
});

test('values are filled in', () => {
  assert.equal(translate('en', 'notif_commission_body', { amount: '12.50' }), '12.50 SAR was added to your balance from your code');
  assert.equal(translate('ar', 'email_otp_valid', { minutes: 10 }), 'صالح لمدة 10 دقائق. إذا لم تطلب هذا الرمز، تجاهل هذه الرسالة.');
});

test('the code no longer writes these notices and refusals in Arabic', () => {
  const arabic = /[\u0600-\u06FF]/;
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const file of ['services/walletService.js', 'controllers/paymentController.js', 'controllers/adController.js']) {
    const calls = read(file).match(/notifyUser(?:Text)?\([\s\S]*?\}\)/g) || [];
    assert.ok(calls.length, `${file} sends notices`);
    for (const call of calls) assert.ok(!arabic.test(call), `${file}: ${call.slice(0, 90)}`);
  }
  const refusals = read('models/Offer.js').match(/new ApiError\([^)]*\)/g) || [];
  // the two the site already translates by its own table stay as they were («الطلب غير موجود», «العرض غير موجود», the price)
  const left = refusals.filter(call => arabic.test(call) && !/غير موجود|غير صحيحة: \$\{field\}/.test(call));
  assert.deepEqual(left, []);
});
