# Product

<!-- impeccable:product-schema 1 -->

<!-- Source: the user's /build-site brief and the preceding build conversation. No separate interview round was run (the user asked not to be interrupted); facts below are taken from that brief, not guessed. -->

## Platform

web

## Users

- **Karthik, Investment Head** — runs the pilot. Needs complete visibility into every trade, the reasoning and evidence behind it, the risk checks, the source reliability and the daily cost of running the system. Works at a desk, wants density and traceability.
- **Mr Anand, Owner** — wants one clear answer: is the portfolio growing, is the system working, is it inside its rules. Does not want API logs or prompts.
- **14 client families** — each family's point of contact sees only their own share of the portfolio (their allocation, value, returns, exposure, recent trades, decisions).

## Product Purpose

ANCHORLINE — The Signal Ledger is an autonomous, evidence-led paper-trading system for Anchorline Capital, a family office in Coimbatore managing the savings of 14 families. It replaces a two-hour pre-market analyst routine: it reads news and filings, decides whether a trade is justified, executes on an Alpaca paper account, exits within three trading days, and learns which sources to trust. Success is a trace from news to outcome that Karthik can audit without reading code, and a pilot that stays inside its fixed rules without anyone being awake.

Tagline: *Every decision has a signal. Every signal has a reason.*

## Positioning

Not an AI stock-recommendation chatbot. The mechanism a neighbour could not truthfully copy is the **Decision Ledger**: every position carries a complete journey — news → AI analysis → score → independent risk validation → paper order → monitoring → exit → source-reliability learning — backed by recorded evidence, with declined opportunities recorded too.

## Operating Context

- US market sessions run 8:00 PM – 2:30 AM IST; the team is asleep, so the product must be readable in the morning as an audit of the night.
- Pilot window 14–18 Dec 2026, $100,000 paper capital, Alpaca paper account only, target ≥ 20 completed trades (never forced).
- Karthik changes conditions by e-mail; a daily report is e-mailed before each open.

## Capabilities and Constraints

- Existing and to be preserved: Next.js 16 App Router + TypeScript dashboard; Node worker; Postgres (PGlite locally); Alpaca paper broker adapter; news adapters; Anthropic structured analysis; deterministic risk engine; three-trading-day exit automation; Beta-Binomial source reliability; e-mail command processing with versioned policy; daily reports; cost tracking; demo/replay mode kept apart from live data (`mode` column).
- Fixed rules (code constants): paper only, max 10 % per stock, max 3 trading days, cash never negative.
- Never real money. Never expose keys. Never invent data, trades, family allocations or costs.
- The 14 families' real allocation percentages are **not supplied**; placeholders are labelled.
- Unmeasurable costs read “Not configured”, never $0.

## Brand Commitments

- Name ANCHORLINE; product identity THE SIGNAL LEDGER; tagline above.
- Binding palette from the user: deep midnight navy, warm ivory, muted bronze, charcoal, restrained green/red for financial direction. Editorial serif for selected headings, clean sans for the interface, tabular numerals for money.
- Binding avoid-list from the user: generic AI-dashboard templates, purple gradients, heavy glassmorphism, oversized rounded cards, decorative charts, needless animation.

## Evidence on Hand

- The running application and its demo replay dataset (simulated, watermarked).
- No client logos, testimonials, real family data or real portfolio history exist; none may be fabricated. No supplied product photograph.

## Product Principles

1. Evidence before assertion: every number and decision links to a record.
2. Honest about state: demo vs live, simulated vs real, configured vs not configured, missed vs covered sessions.
3. The risk engine has the last word; the interface makes that visible.
4. Each audience gets its own depth — Karthik the full trail, Anand one answer, families only their own share.
5. A quiet day is a valid, explained outcome.

## Accessibility & Inclusion

Readable at desk and on a phone; WCAG AA contrast; status never conveyed by colour alone; keyboard-operable tables and filters.
