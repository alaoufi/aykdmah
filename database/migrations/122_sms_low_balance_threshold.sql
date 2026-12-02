-- AYK-523: the balance limit under which the super administrators are told that the SMS balance is running out (Taqnyat's currency, riyals).
INSERT IGNORE INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description) VALUES
('sms_low_balance_threshold', '20', 'number', 'auth', 0, 'حد تنبيه رصيد الرسائل النصية (بالريال)');
