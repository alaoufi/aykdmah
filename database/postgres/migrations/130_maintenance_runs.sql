-- Auto-generated from database/migrations/130_maintenance_runs.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

CREATE TABLE IF NOT EXISTS maintenance_runs (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP NULL,
  trigger_by VARCHAR(12) NOT NULL DEFAULT 'schedule',
  ok_count INT NOT NULL DEFAULT 0,
  warn_count INT NOT NULL DEFAULT 0,
  fail_count INT NOT NULL DEFAULT 0,
  report JSONB NULL
);
CREATE INDEX IF NOT EXISTS idx_maintenance_runs_started ON maintenance_runs (started_at);
