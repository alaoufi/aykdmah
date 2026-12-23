-- Auto-generated from database/migrations/132_footer_stats_visible.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

INSERT INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description)
VALUES ('footer_stats_visible', 'true', 'boolean', 'general', 1, 'إظهار مجموعة أسفل الموقع: عدد طالبي ومقدمي الخدمة وعداد الزوار وسطر الحقوق والإصدار')
ON CONFLICT (setting_key) DO NOTHING;
