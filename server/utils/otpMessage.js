// AYK-520 (the owner: «رمز التحقق الخاص بك هو … لا تشارك الرمز مع شخص آخر» then the site's address, «trbhh.sa»): the one text of the SMS
// that carries a verification code, for the sign-up / password codes and for the account's own phone verification.
const SMS_SITE = 'trbhh.sa';

function otpSmsText(code) {
  return `رمز التحقق الخاص بك هو: ${code}\nلا تشارك الرمز مع شخص آخر\n${SMS_SITE}`;
}

module.exports = { otpSmsText, SMS_SITE };
