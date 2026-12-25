-- Auto-generated from database/migrations/133_offer_started_by.sql
-- DO NOT EDIT — regenerate via 'NODE_ENV=test node scripts/append-pg-migrations.cjs'

ALTER TABLE offers ADD COLUMN IF NOT EXISTS started_by INT NULL;
