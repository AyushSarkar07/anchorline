# Metric dictionary

All dashboard figures **and** the daily e-mail come from `src/lib/metrics.ts` (and `src/lib/families.ts`), so they cannot disagree. Equity, cash and positions are taken from the **broker snapshot** (`portfolio_snapshots`), not recomputed from our own trades.

| Metric | Definition | Numerator / denominator / source |
|---|---|---|
| Starting capital | Fixed pilot capital | $100,000 constant |
| Current equity | Broker equity at latest snapshot | `portfolio_snapshots.equity` |
| Cash | Broker cash at latest snapshot (never < 0) | `portfolio_snapshots.cash` |
| Invested | Σ market value of open positions | `portfolio_snapshots.invested` |
| Realised P&L | Σ (exit price − entry price) × qty over **closed** trades | `trades.realised_pnl` where `status='closed'` |
| Unrealised P&L | Σ broker `unrealized_pl` of open positions | snapshot |
| Total P&L / return % | equity − 100,000; ÷ 100,000 | snapshot |
| Completed trades | Closed trades with a recorded entry fill **and** exit fill, `mode='live'` only | `COUNT(trades)`; target 20; demo never counted |
| Exposure % (per stock) | position market value ÷ equity | snapshot positions ÷ equity; hard cap 10 % |
| Max exposure % | max of the above across positions | snapshot |
| Trade return % | (exit price ÷ entry price − 1) × 100, volume-weighted over exit fills | `trades.return_pct` |
| Thesis supported | Return > 0 for a long-only “up” thesis | `trades.thesis_correct` |
| Thesis hit-rate | supported closed trades ÷ closed trades | Portfolio page |
| Reconciliation Δ1 | equity − (cash + invested) | must be ≈ 0 |
| Reconciliation Δ2 | equity − 100,000 − realised − unrealised | ≈ 0 absent fees/dividends; shown, never hidden |
| Opportunity score | Σ weight × factor − 0.25 × contradiction | `opportunities.components` (every factor stored with its explanation) |
| Source score | posterior mean α/(α+β), prior strength 6 | `source_stats` |
| Source confidence | n_eff ÷ (n_eff + 6), n_eff = α+β−6 | `source_stats` |
| Source credit | primary 60 %; corroborating sources share 40 % ∝ their trust | `opportunities.contributions` |
| Holding remaining | trading days between now and deadline close | `trades.deadline_at` + exchange calendar |
| Family value | family `allocation_pct` % × portfolio figure | Σ over 14 families = portfolio (tested) |
| LLM cost | (input tokens × in-price + output tokens × out-price) ÷ 10⁶ | tokens observed; price from env ⇒ labelled *estimated*; no price ⇒ *Not configured* |
| Cost per completed trade | cumulative known cost ÷ closed trades | “Not available” while denominator is 0 |
| Cost per analysed event | cumulative known cost ÷ rows in `analyses` | |
| Est. pilot-end cost | known cost run-rate × 5 sessions | “Estimate unavailable” without data |

Cost bases: **actual** (billed) · **estimated** (observed usage × configured price, or configured daily amount) · **unverified** (usage with no price) · **not_configured** (no number — rendered as text, never $0).
