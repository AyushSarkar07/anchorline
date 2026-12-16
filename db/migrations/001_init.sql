-- ANCHORLINE · The Signal Ledger — initial schema.
-- `mode` separates LIVE pilot records ('live') from clearly-labelled demo/replay records ('demo').
-- Demo rows are never counted toward the 20 completed live trades.

CREATE TABLE IF NOT EXISTS policy_versions (
  id            BIGSERIAL PRIMARY KEY,
  mode          TEXT NOT NULL DEFAULT 'live',
  version       INTEGER NOT NULL,
  config        JSONB NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('default','email','api')),
  requested_by  TEXT,
  email_id      BIGINT,
  note          TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (mode, version)
);

CREATE TABLE IF NOT EXISTS sources (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  url         TEXT,
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  base_trust  NUMERIC NOT NULL CHECK (base_trust >= 0 AND base_trust <= 1),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Beta-Binomial posterior per source and mode. alpha/beta include the prior.
CREATE TABLE IF NOT EXISTS source_stats (
  source_id   TEXT NOT NULL REFERENCES sources(id),
  mode        TEXT NOT NULL,
  considered  INTEGER NOT NULL DEFAULT 0,
  traded      INTEGER NOT NULL DEFAULT 0,
  completed   NUMERIC NOT NULL DEFAULT 0,
  wins        NUMERIC NOT NULL DEFAULT 0,
  losses      NUMERIC NOT NULL DEFAULT 0,
  sum_return  NUMERIC NOT NULL DEFAULT 0,
  alpha       NUMERIC NOT NULL,
  beta        NUMERIC NOT NULL,
  score       NUMERIC NOT NULL,
  confidence  NUMERIC NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, mode)
);

CREATE TABLE IF NOT EXISTS source_score_history (
  id          BIGSERIAL PRIMARY KEY,
  source_id   TEXT NOT NULL REFERENCES sources(id),
  mode        TEXT NOT NULL,
  trade_id    TEXT,
  score_before NUMERIC NOT NULL,
  score_after  NUMERIC NOT NULL,
  confidence_after NUMERIC NOT NULL,
  contribution NUMERIC,
  outcome     TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS news_events (
  id            TEXT PRIMARY KEY,
  mode          TEXT NOT NULL,
  source_id     TEXT NOT NULL REFERENCES sources(id),
  external_id   TEXT,
  headline      TEXT NOT NULL,
  url           TEXT NOT NULL,
  publisher     TEXT,
  published_at  TIMESTAMPTZ NOT NULL,
  discovered_at TIMESTAMPTZ NOT NULL,
  tickers       JSONB NOT NULL DEFAULT '[]',
  category      TEXT,
  entities      JSONB NOT NULL DEFAULT '[]',
  content       TEXT,
  fingerprint   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','analysing','analysed','duplicate','skipped','error')),
  dup_of        TEXT,
  status_note   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (mode, source_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_news_status ON news_events(mode, status);
CREATE INDEX IF NOT EXISTS idx_news_fp ON news_events(mode, fingerprint);
CREATE INDEX IF NOT EXISTS idx_news_pub ON news_events(published_at);

CREATE TABLE IF NOT EXISTS analyses (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES news_events(id),
  mode        TEXT NOT NULL,
  model       TEXT NOT NULL,
  simulated   BOOLEAN NOT NULL DEFAULT FALSE,
  output      JSONB NOT NULL,
  usage       JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_analyses_event ON analyses(event_id);

CREATE TABLE IF NOT EXISTS opportunities (
  id             TEXT PRIMARY KEY,
  mode           TEXT NOT NULL,
  event_id       TEXT NOT NULL REFERENCES news_events(id),
  analysis_id    TEXT NOT NULL REFERENCES analyses(id),
  ticker         TEXT NOT NULL,
  decision       TEXT NOT NULL CHECK (decision IN ('TRADE','WATCH','REJECT')),
  score          NUMERIC NOT NULL,
  components     JSONB NOT NULL,
  reasons        JSONB NOT NULL,
  policy_version INTEGER NOT NULL,
  source_trust   JSONB NOT NULL,
  contributions  JSONB NOT NULL,
  status         TEXT NOT NULL DEFAULT 'eligible',
  risk_result    JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (mode, event_id, ticker)
);
CREATE INDEX IF NOT EXISTS idx_opp_mode ON opportunities(mode, decision);

CREATE TABLE IF NOT EXISTS trades (
  id              TEXT PRIMARY KEY,
  mode            TEXT NOT NULL,
  opportunity_id  TEXT NOT NULL REFERENCES opportunities(id),
  event_id        TEXT NOT NULL REFERENCES news_events(id),
  ticker          TEXT NOT NULL,
  company         TEXT,
  status          TEXT NOT NULL CHECK (status IN ('order_submitted','partially_filled','open','closing','closed','exception','cancelled','rejected')),
  expected_direction TEXT NOT NULL DEFAULT 'up',
  target_qty      NUMERIC NOT NULL,
  entry_price     NUMERIC,
  entry_qty       NUMERIC NOT NULL DEFAULT 0,
  entry_at        TIMESTAMPTZ,
  entry_day       DATE,
  deadline_at     TIMESTAMPTZ,
  exit_price      NUMERIC,
  exit_qty        NUMERIC NOT NULL DEFAULT 0,
  exit_at         TIMESTAMPTZ,
  exit_reason     TEXT,
  realised_pnl    NUMERIC,
  return_pct      NUMERIC,
  thesis_correct  BOOLEAN,
  allocation_pct  NUMERIC,
  risk_checks     JSONB,
  policy_version  INTEGER NOT NULL,
  explanation     TEXT,
  invalidation    TEXT,
  headline        TEXT,
  news_url        TEXT,
  source_scores_at_entry JSONB,
  source_scores_after    JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trades_mode_status ON trades(mode, status);

CREATE TABLE IF NOT EXISTS orders (
  id               TEXT PRIMARY KEY,
  mode             TEXT NOT NULL,
  trade_id         TEXT NOT NULL REFERENCES trades(id),
  purpose          TEXT NOT NULL CHECK (purpose IN ('entry','exit')),
  client_order_id  TEXT NOT NULL UNIQUE,
  broker_order_id  TEXT,
  symbol           TEXT NOT NULL,
  side             TEXT NOT NULL CHECK (side IN ('buy','sell')),
  qty              NUMERIC NOT NULL,
  est_price        NUMERIC,
  status           TEXT NOT NULL,
  filled_qty       NUMERIC NOT NULL DEFAULT 0,
  avg_fill_price   NUMERIC,
  attempts         INTEGER NOT NULL DEFAULT 1,
  last_error       TEXT,
  submitted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw              JSONB
);
CREATE INDEX IF NOT EXISTS idx_orders_trade ON orders(trade_id);

CREATE TABLE IF NOT EXISTS fills (
  id         BIGSERIAL PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id),
  qty        NUMERIC NOT NULL,
  price      NUMERIC NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS portfolio_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  mode          TEXT NOT NULL,
  at            TIMESTAMPTZ NOT NULL,
  equity        NUMERIC NOT NULL,
  cash          NUMERIC NOT NULL,
  invested      NUMERIC NOT NULL,
  realised_pnl  NUMERIC NOT NULL,
  unrealised_pnl NUMERIC NOT NULL,
  max_exposure_pct NUMERIC NOT NULL,
  positions     JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_snap_mode_at ON portfolio_snapshots(mode, at);

CREATE TABLE IF NOT EXISTS families (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  allocation_pct  NUMERIC NOT NULL CHECK (allocation_pct >= 0 AND allocation_pct <= 100),
  is_placeholder  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS emails_in (
  id            BIGSERIAL PRIMARY KEY,
  mode          TEXT NOT NULL DEFAULT 'live',
  message_id    TEXT NOT NULL UNIQUE,
  in_reply_to   TEXT,
  from_addr     TEXT NOT NULL,
  subject       TEXT,
  body          TEXT,
  received_at   TIMESTAMPTZ NOT NULL,
  sender_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_note TEXT,
  classification TEXT,
  status        TEXT NOT NULL DEFAULT 'received',
  policy_version INTEGER,
  result        JSONB,
  processed_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS emails_out (
  id          BIGSERIAL PRIMARY KEY,
  mode        TEXT NOT NULL DEFAULT 'live',
  kind        TEXT NOT NULL,
  to_addr     TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body_text   TEXT NOT NULL,
  body_html   TEXT,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  report_date DATE,
  in_reply_to_email BIGINT,
  message_id  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ,
  UNIQUE (mode, kind, report_date)
);

CREATE TABLE IF NOT EXISTS cost_records (
  id          BIGSERIAL PRIMARY KEY,
  mode        TEXT NOT NULL DEFAULT 'live',
  day         DATE NOT NULL,
  category    TEXT NOT NULL,
  provider    TEXT NOT NULL,
  quantity    NUMERIC,
  unit        TEXT,
  unit_price  NUMERIC,
  amount      NUMERIC,
  currency    TEXT NOT NULL DEFAULT 'USD',
  basis       TEXT NOT NULL CHECK (basis IN ('actual','estimated','unverified','not_configured')),
  ref         TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cost_day ON cost_records(mode, day);

CREATE TABLE IF NOT EXISTS job_runs (
  id          BIGSERIAL PRIMARY KEY,
  job         TEXT NOT NULL,
  slot        TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('running','ok','skipped','failed')),
  started_at  TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  detail      JSONB,
  error       TEXT,
  UNIQUE (job, slot)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id        BIGSERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  mode      TEXT NOT NULL DEFAULT 'live',
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id TEXT,
  detail    JSONB
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_events(mode, at);

CREATE TABLE IF NOT EXISTS system_errors (
  id        BIGSERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  mode      TEXT NOT NULL DEFAULT 'live',
  component TEXT NOT NULL,
  message   TEXT NOT NULL,
  detail    JSONB,
  severity  TEXT NOT NULL DEFAULT 'error'
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
