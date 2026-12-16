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

## Component map

```
 GitHub timer / cron  ->  /api/cron/tick  ->  tick(): claims (job, slot) rows in Postgres
                                                   |
   news adapters (Alpaca news, SEC 8-K, PR Newswire, Fed, BLS)  ->  ingest  ->  news_events
   news_events  ->  analyse (Gemini, JSON only, capped per day)  ->  opportunities (score, reasons)
   opportunities  ->  decide: score, then the risk engine (20+ checks, fails closed, link must open)  ->  paper order (Alpaca)
   Alpaca  ->  reconcile (the broker is the source of truth)  ->  trades, fills  ->  snapshots  ->  dashboards
   exits: deadline, exposure guard, stop, take-profit, PAUSE AND CLOSE  ->  paper sell  ->  learn (source reliability)
   mailbox (IMAP)  ->  emailcmd: verify sender, strip quotes, parse, apply or answer  ->  policy_versions  +  reply (SMTP)
   daily report 7:30 PM IST  ->  squad_1@pg27.mesaschool.co
```

## What happens when something goes wrong

| Situation | What the system does | Where it is shown or tested |
|---|---|---|
| A news feed blocks us (HTTP 403, 404, timeout) | That feed is skipped and logged; every other feed still runs. A feed that blocks every automated client is not polled | System Activity |
| The language model is down or returns bad JSON (HTTP 503) | Retried; if it still fails the event stays unanalysed and is tried again on the next tick. No analysis means no trade | `tests/lib.test.ts` (Gemini adapter) |
| The daily model-call cap is reached | Analysis stops for the day and says so; exits and reports still run | `tests/hardening.test.ts` |
| The news link behind an opportunity does not open | The risk engine refuses the entry (fails closed). No link, no order | `tests/hardening.test.ts` |
| The risk engine cannot decide (missing price, unknown trust) | The check counts as failed and nothing is ordered | `tests/risk.test.ts` |
| The broker rejects an order | Recorded as rejected, with no phantom position. Fills only ever come from the broker's own order record | `tests/pipeline.test.ts` |
| A position reaches its deadline, or drifts above 9.5% of equity | Sold at the next tick, whatever the news says | `tests/risk.test.ts`, `tests/hardening.test.ts` |
| Karthik's e-mail is ambiguous | No change; the reply asks one specific question | `tests/email.test.ts` |
| Karthik asks for something the fixed rules forbid (live trading, margin, more than 10%) | Rejected with the reason; the active policy is unchanged | `tests/email.test.ts` |
| Karthik writes something that is not a rule change (a question, a greeting) | Recorded and answered from the stored records; nothing changes | `tests/inbound.test.ts` |
| A reply quotes our own report, has a signature, or the command is only in the subject | The quoted history and signature are ignored; the command is still read | `tests/inbound.test.ts` |
| The mail was already opened, or went to spam | The mailbox read covers the last three days, seen or not, inbox and spam, and skips Message-IDs already stored | `tests/inbound.test.ts` |
| Mail from anyone else, or a failed DMARC check | Recorded as unauthorised, no reply, no effect | `tests/email.test.ts`, `tests/inbound.test.ts` |
| Karthik says PAUSE, RESUME or PAUSE AND CLOSE | Exact commands, no model needed; new entries stop at once, and PAUSE AND CLOSE sells everything at the next tick | `tests/hardening.test.ts` |
| An outgoing e-mail fails | Marked failed and retried by the outbox without duplicating | `tests/email.test.ts` |
| A tick runs twice, or the worker restarts mid-order | Each (job, slot) is claimed once in the database, and a pending order is found again by its client order id, so nothing runs or is ordered twice | `tests/pipeline.test.ts` |
| The scheduler stops or a job hangs | A job still "running" after 10 minutes is marked abandoned; a gap of more than 12 minutes in market hours sends an alert e-mail | `src/engine/scheduler.ts`, `/status` |
| The database cannot be reached | Pages show an error state and `/status` says so; nothing is ordered | `src/app/error.tsx`, `/status` |
