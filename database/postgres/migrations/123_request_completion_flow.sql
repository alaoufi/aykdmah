-- Auto-generated from database/migrations/123_request_completion_flow.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_step VARCHAR(24) NULL DEFAULT NULL;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_next_at TIMESTAMP NULL DEFAULT NULL;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS flow_asks SMALLINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_requests_flow_next ON requests (flow_next_at) WHERE flow_step IS NOT NULL;
