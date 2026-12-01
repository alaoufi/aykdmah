-- -----------------------------------------------------
-- Migration 124: the SMS provider account kept from the admin panel (AYK-527)
--
-- One row (id = 1). `config` holds the provider, sender, user name and the request set-up (never a key); the API key is
-- stored only encrypted (AES-256-GCM, key from the server environment) and `key_last4` is the only part ever shown.
-- No row = the SMS goes out through the active integration of the «Integrations» page, exactly as before.
--
-- Rollback:
--   DROP TABLE IF EXISTS sms_account;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS sms_account (
  id SMALLINT PRIMARY KEY,
  config TEXT NOT NULL,
  api_key_encrypted TEXT NULL,
  key_last4 VARCHAR(4) NULL,
  updated_by INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
