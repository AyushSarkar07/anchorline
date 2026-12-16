# Requirements traceability

Each line of the brief, the code that delivers it, and the test or page that shows it working. Paths are relative to the repository root.

| # | The brief asks for | Delivered by | Shown or tested by |
|---|---|---|---|
| 1 | Alpaca **paper** account only, $100,000 pooled | `src/adapters/alpaca.ts` (endpoint fixed to the paper API, account must be ACTIVE with a `PA` prefix), `FIXED_RULES.PAPER_ONLY` in `src/lib/policy.ts` | `tests/risk.test.ts`, `/status` (Paper only), Risk Monitor compliance proof |
| 2 | Reads company announcements, filings and economic news | `src/adapters/news.ts`, `src/engine/ingest.ts`, `src/engine/sources.ts` (SEC EDGAR, wires, Alpaca news, official feeds) | `tests/pipeline.test.ts`, Source Intelligence page |
| 3 | Runs on its own, no analyst, no button | `src/engine/scheduler.ts` (idempotent `tick()`), `src/app/api/cron/tick/route.ts`, the GitHub timer repo, watchdog e-mail | `/status` (last completed cycle), `tests/hardening.test.ts` |
| 4 | Every position starts from a specific news event | `trades.event_id` and `news_url` are required; risk check `news_link_reachable` (`src/lib/risk.ts`, `src/lib/evidence.ts`) | Compliance proof row "Every trade has a news event"; Decision Ledger |
| 5 | No stock above 10% of equity | `FIXED_RULES.MAX_STOCK_PCT`; entry check in `src/lib/risk.ts`; drift guard sells above 9.5% (`exitDue`, reason `exposure_cap`) | Compliance proof (now and worst ever), Risk Monitor, `tests/risk.test.ts` |
| 6 | Cash never runs out | Sizing from available cash plus a hard `cash >= 0` check; no margin | Compliance proof (lowest cash ever recorded) |
| 7 | Every position sold within 3 trading days | `exitDeadline()` in `src/lib/calendar.ts` set at entry; `src/engine/exits.ts` | Compliance proof (late exits), Risk Monitor countdowns, `tests/lib.test.ts` |
| 8 | At least 20 completed trades, never forced | Pace is reported, never used to lower a bar; `src/lib/metrics.ts` | Overview "Completed trades / 20" |
| 9 | Written reason a person can check, including the news | `src/engine/analyze.ts`, `decide.ts`; 8-step journey on `/ops/ledger/[id]` | Decision Ledger |
| 10 | The system chooses sources and how far to trust each | `src/engine/sources.ts`, `src/lib/reliability.ts` (Beta-Binomial, prior strength 6) | Source Intelligence |
| 11 | After a trade closes it learns; a source that keeps leading it wrong counts for less | `src/engine/learn.ts` updates every contributing source in proportion to its contribution; trust below `min_source_trust` blocks a trade | `tests/pipeline.test.ts`, score history on Source Intelligence |
| 12 | Karthik e-mails a change; the system follows it from then on | `src/engine/emailcmd.ts` (PAUSE, RESUME, PAUSE AND CLOSE are exact; the rest parsed by the model and validated by `applyPatch`), versioned `policy_versions` | `tests/email.test.ts`, Emails and Policy |
| 13 | Other e-mails may arrive | The mailbox is read only from allowed senders; everything else is never copied into the database | `tests/hardening.test.ts` |
| 14 | A short e-mail each evening before the US open, quiet days included | `src/engine/report.ts`, scheduled for 7:30 PM IST; sent reports are in `emails_out` | `tests/email.test.ts` (including the demo-versus-live regression) |
| 15 | Live dashboard: trades and progress | `/ops`, `/ops/portfolio`, `/ops/ledger` | `/review` (read-only, no login) |
| 16 | Karthik: every trade, reason, and daily operating cost | `/ops/*`, `/ops/costs` (only real, configured prices; unset prices read "Not configured") | Costs page |
| 17 | Family representative view of their own share | `/family`, `src/lib/families.ts`; the family always comes from the session, never the URL | `tests/security.test.ts`, `tests/families.test.ts` |
| 18 | Mr Anand: overall summary | `/owner` | Owner view |
| 19 | Reports go to `squad_1@pg27.mesaschool.co`; changes come from the same address | `REPORT_TO`, `COMMAND_SENDERS` | Emails and Policy |
| 20 | Graders read orders, positions and fills in the paper account | Our order id is the trade id plus `-entry` or `-exit-1`; fills come from the broker, never the submit call | `/verify`, `src/engine/reconcile.ts` |
| 21 | Graders follow the news links | Link checked before every trade (`src/lib/evidence.ts`) | Decision Ledger |
| 22 | A link that does not open scores zero | Public landing page, `/verify`, `/status` and `/review` open with no login | Browser tests on the production site |
| 23 | Nothing is investment advice | Footers on public pages and in e-mails | Landing page |

## Where this build differs from the brief or goes further

- **Position limit.** The brief says 10%. The system refuses entries that would exceed it and sells anything that drifts past 9.5%.
- **Family percentages.** The brief gave none. The operator supplied 14 percentages totalling exactly 100.0000%; they are recorded as allocation version 1 and can be changed at `/ops/families`.
- **Missed sessions.** 14 and 15 December happened before the system existed. They are disclosed on the overview, not backfilled.
- **Costs.** No price was invented. Costs show "Not configured" until real hosting, database and model prices are set.
