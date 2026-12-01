-- -----------------------------------------------------
-- Migration 127: the administration speaks about a request, and asks "why?" (AYK-531)
--
-- * support_tickets.request_id: the thread of the administration with one person about one request (the confirmations,
--   «is it done?», the question about what blocks it, the question after a rating under five stars, and the person's answers).
-- * reviews.low_rating_reason: why the reviewer was not fully satisfied (rating under 5); seen by the administration only.
--
-- Rollback:
--   ALTER TABLE support_tickets DROP COLUMN IF EXISTS request_id;
--   ALTER TABLE reviews DROP COLUMN IF EXISTS low_rating_reason;
-- -----------------------------------------------------

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS request_id INT NULL;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS low_rating_reason TEXT NULL;
CREATE INDEX IF NOT EXISTS idx_support_tickets_request ON support_tickets (user_id, request_id);
