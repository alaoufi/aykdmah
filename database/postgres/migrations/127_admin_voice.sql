-- Auto-generated from database/migrations/127_admin_voice.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS request_id INT NULL;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS low_rating_reason TEXT NULL;
CREATE INDEX IF NOT EXISTS idx_support_tickets_request ON support_tickets (user_id, request_id);
