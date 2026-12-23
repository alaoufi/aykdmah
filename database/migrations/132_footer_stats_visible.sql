-- AYK-559: one switch in the admin settings hides or shows the group at the bottom of every page: the numbers of
-- clients and providers, the visitors counter, and the copyright and version line. Shown by default. Additive only.
-- Rollback: deploy the preceding application code; the row is then ignored and the group always shows.
INSERT INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description)
VALUES ('footer_stats_visible', 'true', 'boolean', 'general', 1, 'إظهار مجموعة أسفل الموقع: عدد طالبي ومقدمي الخدمة وعداد الزوار وسطر الحقوق والإصدار')
ON CONFLICT (setting_key) DO NOTHING;
