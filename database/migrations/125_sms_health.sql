-- -----------------------------------------------------
-- Migration 125: watching the link to the SMS provider (AYK-528)
--
-- * sms_health_state: one row (id = 1) with the current state, the failure streak and the last check.
-- * sms_outages: one row per outage (start, end, why, how it was noticed) so that the provider can be held to account.
--
-- Rollback:
--   DROP TABLE IF EXISTS sms_outages;
--   DROP TABLE IF EXISTS sms_health_state;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS sms_health_state (
  id SMALLINT PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'unknown',
  fail_streak INT NOT NULL DEFAULT 0,
  last_check_at TIMESTAMP NULL,
  last_ok_at TIMESTAMP NULL,
  last_error TEXT NULL,
  provider VARCHAR(40) NULL
);
INSERT IGNORE INTO sms_health_state (id, status) VALUES (1, 'unknown');

CREATE TABLE IF NOT EXISTS sms_outages (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMP NULL,
  provider VARCHAR(40) NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'probe',
  error TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_sms_outages_started ON sms_outages (started_at);
