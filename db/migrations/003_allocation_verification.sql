-- A recorded sign-off for one allocation version: who confirmed it, how, when and on what basis.
-- "Verified" on the dashboards means a row exists here for the CURRENT version. Any later change makes a new
-- version with no sign-off, so the label drops back to "recorded" until it is confirmed again.
CREATE TABLE IF NOT EXISTS family_allocation_verifications (
  id          BIGSERIAL PRIMARY KEY,
  version     INTEGER NOT NULL UNIQUE,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by TEXT NOT NULL,
  method      TEXT NOT NULL CHECK (method IN ('operator_statement','karthik_signoff','email_confirmation')),
  source_note TEXT NOT NULL,
  email_id    BIGINT
);
