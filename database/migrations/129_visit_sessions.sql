-- -----------------------------------------------------
-- Migration 129: where the visitors come from (AYK-548)
--
-- * visit_sessions: one row per visit (a session ends after 30 minutes without activity): the source (campaign, click id,
--   referrer or the app browser), the device, where (country, region, city) and what network, how the visitor behaved,
--   how far the sign-up went, and a class (real, quick exit, suspicious). The address itself is never stored.
-- * geo_city_sa / geo_asn_flag: Saudi city ranges and the networks of telecom companies / data centres, read once a
--   month from the free DB-IP "Lite" databases (CC BY 4.0) so an address is looked up here and never sent to anyone.
--
-- Rollback:
--   DROP TABLE IF EXISTS visit_sessions; DROP TABLE IF EXISTS geo_city_sa; DROP TABLE IF EXISTS geo_asn_flag;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS visit_sessions (
  sid VARCHAR(40) PRIMARY KEY,
  visitor_key VARCHAR(40) NOT NULL,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  source VARCHAR(60) NOT NULL DEFAULT 'direct',
  is_paid SMALLINT NOT NULL DEFAULT 0,
  campaign VARCHAR(80) NULL,
  referrer_host VARCHAR(80) NULL,
  in_app VARCHAR(20) NULL,
  device VARCHAR(10) NOT NULL DEFAULT 'desktop',
  os VARCHAR(12) NULL,
  country VARCHAR(2) NULL,
  region VARCHAR(60) NULL,
  city VARCHAR(60) NULL,
  network VARCHAR(12) NULL,
  landing VARCHAR(120) NULL,
  pages INT NOT NULL DEFAULT 1,
  seconds INT NOT NULL DEFAULT 0,
  taps INT NOT NULL DEFAULT 0,
  webdriver SMALLINT NOT NULL DEFAULT 0,
  crawler SMALLINT NOT NULL DEFAULT 0,
  quality VARCHAR(8) NOT NULL DEFAULT 'quick',
  signup_stage SMALLINT NOT NULL DEFAULT 0,
  signup_error VARCHAR(160) NULL
);
CREATE INDEX IF NOT EXISTS idx_visit_sessions_started ON visit_sessions (started_at);
CREATE INDEX IF NOT EXISTS idx_visit_sessions_visitor ON visit_sessions (visitor_key, started_at);

CREATE TABLE IF NOT EXISTS geo_city_sa (
  ip_from NUMERIC(40,0) NOT NULL,
  ip_to NUMERIC(40,0) NOT NULL,
  region VARCHAR(60) NULL,
  city VARCHAR(60) NULL,
  loaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_geo_city_sa_from ON geo_city_sa (ip_from);

CREATE TABLE IF NOT EXISTS geo_asn_flag (
  ip_from NUMERIC(40,0) NOT NULL,
  ip_to NUMERIC(40,0) NOT NULL,
  asn INT NULL,
  org VARCHAR(100) NULL,
  kind VARCHAR(12) NOT NULL,
  loaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_geo_asn_flag_from ON geo_asn_flag (ip_from);
