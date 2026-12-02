-- Auto-generated from database/migrations/125_sms_health.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

CREATE TABLE IF NOT EXISTS sms_health_state (
  id SMALLINT PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'unknown',
  fail_streak INT NOT NULL DEFAULT 0,
  last_check_at TIMESTAMP NULL,
  last_ok_at TIMESTAMP NULL,
  last_error TEXT NULL,
  provider VARCHAR(40) NULL
);
INSERT INTO sms_health_state (id, status) VALUES (1, 'unknown');
CREATE TABLE IF NOT EXISTS sms_outages (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMP NULL,
  provider VARCHAR(40) NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'probe',
  error TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_sms_outages_started ON sms_outages (started_at);
