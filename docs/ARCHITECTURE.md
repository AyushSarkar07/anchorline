# Architecture

```
                         ┌───────────── Postgres (single source of truth) ─────────────┐
 News sources ──┐        │ news_events · analyses · opportunities · trades · orders ·   │
 (Alpaca, SEC,  │ ingest │ fills · portfolio_snapshots · source_stats · policy_versions │
 wires, Fed…)   ├───────►│ emails_in/out · cost_records · job_runs · audit_events …     │
                │        └──────▲──────────────▲──────────────────────────▲───────────┘
 Anthropic LLM ─┤ analyse       │              │                          │ reads (same
                │               │ writes       │ writes                   │ metric functions)
 Alpaca PAPER ──┤ orders/fills  │              │                          │
 SMTP / IMAP ───┘          ┌────┴──── WORKER ──┴───┐              ┌───────┴────────┐
                           │ scheduler.tick every  │              │ Next.js app    │
                           │ 30 s; idempotent jobs │              │ /ops /owner    │
                           └───────────────────────┘              │ /family        │
                                                                  └────────────────┘
```

The dashboard and the worker never call each other: they communicate only through Postgres. A dashboard restart cannot interrupt trading; a worker restart loses nothing (all state is persisted; jobs and orders are idempotent).

## Pipeline (per event)

1. **Ingest** (`engine/ingest.ts`) — each `NewsSource` adapter is polled independently (one failure never blocks the rest). Items without a usable URL or a listed ticker are discarded. `published_at` and `discovered_at` are stored separately. Near-duplicates (same fingerprint, or same ticker with headline Jaccard ≥ 0.72 within 48 h) are linked to the first report; a duplicate from a *different* source counts as corroboration, not a new opportunity.
2. **Analyse** (`engine/analyze.ts`) — LLM returns a zod-validated `Analysis` (what happened, category, affected tickers, direction, materiality, priced-in risk, contradictions, reasons not to trade, thesis, invalidation, recommended action). Tickers outside the permitted universe are stripped. News text is treated as untrusted data (prompt-injection defence). No LLM configured ⇒ events stay unanalysed and nothing trades.
3. **Score** (`lib/scoring.ts`) — seven weighted, explained factors (source credibility, materiality, novelty, company-event link, directional clarity, corroboration, market confirmation) minus a contradiction penalty. Outcome: **TRADE / WATCH / REJECT**. Hard gates: action must be `act`, direction `up` (long-only), materiality ≥ min, source trust ≥ min, news age ≤ max, contradiction < 0.6, not already priced in. WATCH items are re-scored every cycle while fresh.
4. **Risk** (`lib/risk.ts`, pure functions) — 20+ checks, including verified paper account, market open, pilot window, fresh price, traceable evidence, source trust, no duplicate position, max positions / daily trades, **10 % cap on projected market value**, **non-negative cash incl. pending orders**. Any unknown input ⇒ fail closed.
5. **Execute** (`engine/execute.ts`) — intent (trade + order row with a deterministic `client_order_id`) is persisted *before* the broker call; submit first looks the order up by client id. A successful submit is **not** a fill.
6. **Reconcile** (`engine/reconcile.ts`) — pulls the broker's own order record; writes fills, partial fills, rejections, cancellations; updates trade status/qty/price/deadline.
7. **Exit** (`engine/exits.ts`, `lib/risk.exitDue`) — independent of news/LLM jobs. Deadline = close of the 3rd trading day (entry day = day 1), computed from the exchange calendar. Exits start `exit_start_minutes_before_close` before it; overdue positions exit at the first open; failed exits stay `closing`, every attempt is an `orders` row, an alert e-mail is queued, and it retries every 2 minutes.
8. **Learn** (`engine/learn.ts`, `lib/reliability.ts`) — Beta-Binomial update per contributing source, weighted by credit share; history rows; the score used at entry is frozen on the trade.

## Scheduled workflows (`engine/scheduler.ts`)

| Job | Cadence | Gate |
|---|---|---|
| exits | 2 min | market open |
| reconcile | 1 min | always |
| email_ingest | 2 min | always |
| news_ingest / analysis | 5 min | always |
| decisions | 5 min | market open |
| snapshot | 10 min (+ closing) | market open |
| outbox (retry e-mail) | 2 min | always |
| costs | 1 h | always |
| daily_report | once per trading day from 30 min before the open; retried every 5 min until delivered | trading day |

Each run claims `(job, slot)` with `INSERT … ON CONFLICT DO NOTHING`, so duplicate workers/restarts cannot double-run a slot. Failures are isolated, recorded in `job_runs` and `system_errors`.

## E-mail commands (`engine/emailcmd.ts`)

Verify sender ∈ `COMMAND_SENDERS` and `Authentication-Results` shows no spf/dkim/dmarc failure → record original → LLM interprets into a structured patch → deterministic validation (`applyPatch`: zod schema + fixed-rule caps) → conflicts/ambiguity/invalid ⇒ rejected with an explanatory reply, active policy untouched → valid ⇒ new `policy_versions` row (versioned, attributed to the e-mail), confirmation sent. Unauthorised mail is stored and ignored with **no** reply (no backscatter). Non-commands are stored as `not_a_command`.

## Schema

See `db/migrations/001_init.sql`. Live and demo rows share tables, separated by a `mode` column (also on `policy_versions`, `emails_in`, `emails_out`).
