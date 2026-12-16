-- Exact family ownership. A share is the fraction share_num / share_den of the pooled portfolio, so 14 equal
-- illustrative shares are exactly 1/14 each and total exactly 100% (14 rounded 7.1429% values would total 100.0006%).
-- Real percentages (four decimals) are stored as units/1,000,000, which also sum exactly.
ALTER TABLE families ADD COLUMN IF NOT EXISTS share_num BIGINT NOT NULL DEFAULT 1;
ALTER TABLE families ADD COLUMN IF NOT EXISTS share_den BIGINT NOT NULL DEFAULT 14;
ALTER TABLE families ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE families ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE families SET share_num = 1, share_den = 14 WHERE is_placeholder;
UPDATE families SET share_num = ROUND(allocation_pct * 10000)::bigint, share_den = 1000000 WHERE NOT is_placeholder;
UPDATE families SET name = 'Family ' || substr(id, 5) WHERE is_placeholder AND id ~ '^fam-[0-9]{2}$';

CREATE TABLE IF NOT EXISTS family_allocation_log (
  id        BIGSERIAL PRIMARY KEY,
  version   INTEGER,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor     TEXT NOT NULL,
  actor_role TEXT,
  kind      TEXT NOT NULL CHECK (kind IN ('save','reset','rejected')),
  success   BOOLEAN NOT NULL,
  error     TEXT,
  before    JSONB,
  after     JSONB
);
