-- AYK-552: the owner can hide a line of the site from «نصوص الموقع» without deleting its text. One row per hidden
-- translation key (hidden in every language); deleting the row shows the line again. Additive table only.
-- Rollback: deploy the preceding application code; the table is then ignored and every line shows again.
CREATE TABLE IF NOT EXISTS ui_text_hidden (
  text_key VARCHAR(200) NOT NULL PRIMARY KEY,
  hidden_by INT NULL,
  hidden_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
