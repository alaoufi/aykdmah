-- -----------------------------------------------------
-- Migration 123: the agreement → in progress → "is it done?" → rating flow (AYK-525)
--
-- * flow_step: ask_client | ask_provider | await_client_confirm (NULL = nothing to ask)
-- * flow_next_at: when the next question is due (a day apart; two days to confirm)
-- * flow_asks: how many times the current person was asked without answering
--
-- Rollback:
--   ALTER TABLE requests DROP COLUMN IF EXISTS flow_step;
--   ALTER TABLE requests DROP COLUMN IF EXISTS flow_next_at;
--   ALTER TABLE requests DROP COLUMN IF EXISTS flow_asks;
-- -----------------------------------------------------

ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_step VARCHAR(24) NULL DEFAULT NULL;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_next_at TIMESTAMP NULL DEFAULT NULL;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_asks SMALLINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_requests_flow_next ON requests (flow_next_at) WHERE flow_step IS NOT NULL;
