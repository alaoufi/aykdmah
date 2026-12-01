-- AYK-519 (the owner: «تأكد أن رمز التحقق المطلوب يكون 4 أرقام»): the verification code is exactly four digits. The server no longer
-- reads this setting (it was bounded 4..10); the stored value is set to 4 so the admin screen shows the truth.
UPDATE settings SET setting_value = '4' WHERE setting_key = 'verify_otp_length' AND setting_value <> '4';
