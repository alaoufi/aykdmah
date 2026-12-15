-- AYK-559: the owner can hide or show the footer's numbers of clients and providers from the admin settings
-- (the visitors counter already has visitors_public). One settings row, shown by default. Additive only.
-- Rollback: deploy the preceding application code; the row is then ignored and the numbers always show.
INSERT INTO settings (setting_key, setting_value, setting_type, setting_group, is_public, description)
VALUES ('members_counts_public', 'true', 'boolean', 'general', 1, 'إظهار عدد طالبي الخدمة ومقدميها أسفل الموقع')
ON CONFLICT (setting_key) DO NOTHING;
