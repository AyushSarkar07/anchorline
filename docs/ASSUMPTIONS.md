# Assumptions & known limitations

Conservative, documented assumptions (change in code/policy only where noted).

## Interpretation of the brief
1. **“Sold within three trading days.”** The entry session is day 1; the position must be flat by the **close of day 3** (`entry day + 2 trading days`). Exits begin 45 min before that close (policy `exit_start_minutes_before_close`). Calendar-aware: holidays, weekends and early closes are skipped. *(Conservative reading; the alternative reading is one day more.)*
2. **Long-only.** Alpaca paper shorting/margin adds risk the brief does not ask for. Bearish news is analysed, recorded and rejected/watched — never traded.
3. **Pilot window** 14–23 Dec 2026 (the brief's 14–18 Dec, extended by the operator to 23 Dec; the weekend of 19–20 Dec has no session, so the last sessions are 21, 22 and 23 Dec) is enforced by the risk engine (`within_pilot_window`). `flatten_by_pilot_end` (default on, e-mail-changeable) closes everything in the final session so the ledger ends clean; the 3-day rule still applies regardless.
4. **Target allocation 6 %/trade** (policy; hard cap 10 % is code). Max 12 open positions, 10 new trades/day, 3 % cash reserve. These are *extra* policies, configurable by e-mail.
5. **Entry cut-off**: no new entries in the last 20 minutes of a session.
6. **Market orders, `day` time-in-force**, whole shares.
7. **Report time**: 30 minutes before the open (7:30 PM IST in winter), every US trading day, even on a quiet day.
8. **Command senders**: `squad_1@pg27.mesaschool.co` by default (the address named in the brief). Configure `COMMAND_SENDERS` if Karthik writes from another address.
9. **Paper-account verification** = endpoint hard-wired to `paper-api.alpaca.markets` **and** an `ACTIVE` account whose number starts with `PA`. If Alpaca's numbering ever differed, the system would fail closed (no trading) rather than risk an unverified account.

## Honest disclosures
* **Missed sessions.** The build was prepared on 16 Dec 2026 inside the pilot window. Sessions 14 and 15 Dec ended before the system could run; they are **not backfilled** and no trades are invented. The dashboard, the daily report and `docs/` state this. 16 Dec evening (8:00 PM IST) is the first session the worker can cover, provided it is deployed before then.
* **20-trade target** cannot be guaranteed from three remaining sessions and is never forced. It is displayed honestly as `n / 20`.
* **Family allocations**: the brief gave none, so the system started with equal 1/14 placeholder shares. The operator then supplied the 14 real percentages (totalling exactly 100.0000%), recorded as allocation version 1. The validator still enforces an exact 100% total on any change.
* **Costs** that cannot be measured are shown as *Not configured*, never $0.
* **LLM in demo** is a rule-based stand-in marked `simulated`; demo news/prices are fixtures.
* **News sources**: some publishers (GlobeNewswire, BLS) block automated requests from certain networks; adapters fail in isolation and the failure is logged and shown. SEC EDGAR requires `SEC_USER_AGENT` with a real contact.
* **Free-tier market data**: Alpaca IEX feed (not consolidated SIP) — adequate for paper trading, may lag consolidated prices.
* **Not verified end-to-end without credentials**: live Alpaca fills, live Anthropic calls, SMTP/IMAP, deployment. All are exercised in tests through the same interfaces with fakes; the checklist lists what to confirm after configuring them.
* **Auth** is access-code based (HMAC-signed httpOnly cookie, 12 h). It is adequate for a pilot demo, not a substitute for SSO. Family access codes are bound to a single family id server-side; there is no id in any URL.
* PGlite (embedded Postgres) is for dev/tests only; production must use `DATABASE_URL`.
