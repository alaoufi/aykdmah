-- Auto-generated from database/migrations/122_sms_low_balance_threshold.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

INSERT INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description) VALUES
('sms_low_balance_threshold', '20', 'number', 'auth', 0, 'حد تنبيه رصيد الرسائل النصية (بالريال)');
