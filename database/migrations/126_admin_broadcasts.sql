-- -----------------------------------------------------
-- Migration 126: messages from the administration to providers (AYK-530)
--
-- * admin_broadcasts: one row per message the administration sent (to one provider, to a profession, or to all).
-- * admin_broadcast_recipients: who received it, when it was read, and the rating the recipient gave it.
-- * support_tickets.broadcast_id: each recipient gets an ordinary support thread (so reading, replying and the
--   per-reader translation already work); the thread points to its broadcast.
--
-- Rollback:
--   ALTER TABLE support_tickets DROP COLUMN IF EXISTS broadcast_id;
--   DROP TABLE IF EXISTS admin_broadcast_recipients;
--   DROP TABLE IF EXISTS admin_broadcasts;
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS admin_broadcasts (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  audience VARCHAR(12) NOT NULL,
  category_id INT NULL,
  region_id INT NULL,
  replies_allowed SMALLINT NOT NULL DEFAULT 0,
  recipients_count INT NOT NULL DEFAULT 0,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_broadcasts_created ON admin_broadcasts (created_at);

CREATE TABLE IF NOT EXISTS admin_broadcast_recipients (
  id SERIAL PRIMARY KEY,
  broadcast_id INT NOT NULL,
  user_id INT NOT NULL,
  ticket_id INT NULL,
  lang VARCHAR(8) NULL,
  read_at TIMESTAMP NULL,
  rating SMALLINT NULL,
  rated_at TIMESTAMP NULL,
  CONSTRAINT uq_broadcast_recipient UNIQUE (broadcast_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_ticket ON admin_broadcast_recipients (ticket_id);

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS broadcast_id INT NULL;
