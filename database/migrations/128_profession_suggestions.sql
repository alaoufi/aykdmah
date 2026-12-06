-- -----------------------------------------------------
-- Migration 128: «لم أجد المهنة المناسبة لي» (AYK-547)
--
-- A requester or a provider (or a visitor registering) who cannot find their profession in the list writes it; it waits
-- for the administration, which approves it (the profession is created, with its translations) or refuses it.
--
-- Rollback:
--   DROP TABLE IF EXISTS profession_suggestions;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS profession_suggestions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  name VARCHAR(100) NOT NULL,
  name_key VARCHAR(120) NOT NULL,
  lang VARCHAR(8) NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  category_id INT NULL,
  decided_by INT NULL,
  decided_at TIMESTAMP NULL,
  reject_reason VARCHAR(300) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_profession_suggestions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_profession_suggestions_status ON profession_suggestions (status, created_at);
CREATE INDEX IF NOT EXISTS idx_profession_suggestions_user ON profession_suggestions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_profession_suggestions_key ON profession_suggestions (name_key, status);
