# ANCHORLINE — The Signal Ledger

Autonomous, evidence-led **paper-trading** operations for Anchorline Capital (Mesa School of Business · Term 2 AI End-Term Build).

```
NEWS → EVIDENCE → AI THESIS → RISK CHECK → PAPER ORDER → TRADE OUTCOME → SOURCE LEARNING
```

Every position is justified by a specific, linked news event; an LLM *suggests*, an independent deterministic risk engine *decides*; Alpaca **paper** orders are verified against real broker fills; every position is closed automatically before its third trading day ends; and each closed trade updates the measurable reliability of the sources that triggered it.

| | |
|---|---|
| Dashboard | Next.js 16 (App Router, TypeScript) — Karthik (`/ops/*`), Mr Anand (`/owner`), family representative (`/family`) |
| Worker | Long-running Node process (`npm run worker`) — all scheduled workflows, idempotent, restart-safe |
| Database | PostgreSQL (Supabase or any Postgres) via `DATABASE_URL`; PGlite for local dev/tests |
| Broker | Alpaca **paper** API only (endpoint hard-wired; fails closed if the account is not a verified paper account) |
| LLM | Anthropic Messages API with forced tool-use → zod-validated structured output |
| News | Alpaca News, SEC EDGAR 8-K, PR Newswire, GlobeNewswire, Federal Reserve, BLS (adapter architecture — add/disable freely) |
| Mail | SMTP out / IMAP in (daily report, policy-change commands, alerts) |

## Quick start (local, no credentials needed)

```bash
npm install
cp .env.example .env.local        # edit as needed
npm run seed:demo                 # deterministic DEMO replay (mode=demo) through the real engine
npm run dev                       # http://localhost:3000   (login code: demo-karthik / demo-anand / demo-family with DEMO_ACCESS=1)
npm test                          # 72 automated tests
```

Run the autonomous worker (live pilot context; fails closed until credentials are set):

```bash
npm run worker                    # ticks every 30 s; /healthz on $PORT
npm run once                      # run one scheduler tick and exit (debugging)
```

## What is real and what is demo

* **LIVE pilot** (`mode='live'`): real Alpaca paper account, real news, real LLM, real e-mail. Nothing is backfilled for sessions before the system started; the dashboards and the daily report disclose those sessions.
* **DEMO / REPLAY** (`mode='demo'`): the *same engine* driven by a simulated broker, a rule-based stand-in for the LLM and fixture news. Every demo page carries a **Demo replay** tag beside its title and a **DEMO** watermark; demo rows are stored under `mode='demo'` (also for policy versions and e-mails) and can never be counted toward the 20 live trades.

## Proof and traceability
- `/status` (public): is it running, and does every fixed rule still hold. No portfolio figures.
- Risk Monitor, "Compliance proof": each rule re-derived from stored broker snapshots, orders and trades, with the worst value ever recorded.
- [docs/REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md): each line of the brief, the code that delivers it and where it is tested.

## Verified family allocations
A family dashboard says VERIFIED only when a sign-off exists for that exact allocation version (who, how, when, on what basis). Placeholders cannot be verified, and any change needs confirming again. Confirm in `/ops/families`, with `npm run families:verify`, or by e-mail (`CONFIRM ALLOCATION` from the authorised address).

## Reviewer view
With `PUBLIC_REVIEW=1`, `/review` starts a no-login, read-only session (overview, ledger, portfolio, sources, risk, costs, owner view, one sample family). E-mail contents, the audit trail and the allocation editor are never exposed to it. Access rules live in one table, `src/lib/access.ts`, shared by the edge proxy and its tests.

## Assessor view
`AUDITOR_CODE` creates a read-only `auditor` role: everything Karthik can read, including e-mails and the audit trail, and nothing he can change. Karthik's code is never shared.

## Fixed rules (code constants — cannot be changed by e-mail, API or config)

* Paper trading only. Max **10 %** of equity in any one stock (checked on market value). Every position sold within **3 trading days**. Cash never negative, no margin.

Everything else (`min_score`, allocation per trade, watchlist, blocklist, source on/off, take-profit/stop-loss, …) is a versioned **policy** that Karthik can change by e-mail; each trade records the policy version it ran under.

## Documentation

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components, data flow, schema, workflows
* [docs/METRICS.md](docs/METRICS.md) — metric dictionary (numerator/denominator of every figure)
* [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) — documented assumptions and known limitations
* [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Supabase + Vercel (dashboard) + worker host, recovery strategy
* [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) — 2–3 minute demo-video script
* [docs/SUBMISSION_CHECKLIST.md](docs/SUBMISSION_CHECKLIST.md) — what you must configure/submit yourself

## Honest status

Built and tested locally: engine, risk, learning, e-mail commands, reports, dashboards, demo replay (72 tests). **Not verifiable without your credentials:** live Alpaca fills, live LLM calls, live SMTP/IMAP, deployment. See the checklist.
