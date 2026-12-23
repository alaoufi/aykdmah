-- Auto-generated from database/migrations/131_ui_text_hidden.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

CREATE TABLE IF NOT EXISTS ui_text_hidden (
  text_key VARCHAR(200) NOT NULL PRIMARY KEY,
  hidden_by INT NULL,
  hidden_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
