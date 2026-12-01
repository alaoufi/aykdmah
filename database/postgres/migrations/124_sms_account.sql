-- Auto-generated from database/migrations/124_sms_account.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

CREATE TABLE IF NOT EXISTS sms_account (
  id SMALLINT PRIMARY KEY,
  config TEXT NOT NULL,
  api_key_encrypted TEXT NULL,
  key_last4 VARCHAR(4) NULL,
  updated_by INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
