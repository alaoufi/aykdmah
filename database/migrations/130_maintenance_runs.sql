-- -----------------------------------------------------
-- Migration 130: the periodic maintenance (AYK-550)
--
-- One row for each run of the daily maintenance (02:40 Riyadh time, or when the administration asks): the checks (links of the services the site
-- depends on — the verification SMS above all —, statistics that must agree, data that is missing or orphaned) and what was cleaned.
-- The report is kept for the last 60 runs.
--
-- Rollback:
--   DROP TABLE IF EXISTS maintenance_runs;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS maintenance_runs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP NULL,
  trigger_by VARCHAR(12) NOT NULL DEFAULT 'schedule',
  ok_count INT NOT NULL DEFAULT 0,
  warn_count INT NOT NULL DEFAULT 0,
  fail_count INT NOT NULL DEFAULT 0,
  report JSON NULL
);
CREATE INDEX IF NOT EXISTS idx_maintenance_runs_started ON maintenance_runs (started_at);
