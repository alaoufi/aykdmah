-- AYK-580: who started an offer/contact row. A requester can open a contact with any provider (and
-- «agree» with him) alone; a review needs the provider's own part. Rows before this migration keep
-- NULL and count as before, so no existing review loses its ground.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS started_by INT NULL;
