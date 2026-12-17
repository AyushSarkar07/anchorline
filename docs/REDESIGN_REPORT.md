# The Signal Observatory: redesign report

Built on branch `redesign-observatory`, then merged to `main` and deployed after the critique and audit below.

## What changed
- **Design system** (`DESIGN.md`): ink, midnight, warm paper, stone, signal amber, muted jade, restrained coral. Instrument Serif for headlines and headline figures, DM Sans for the interface, IBM Plex Mono for times, prices and IDs. Text on paper uses deeper shades of amber, jade and coral so contrast stays above 4.5:1.
- **Signal Spine** (`src/lib/spine.ts`, `src/components/SignalSpine.tsx`): nine stages per opportunity, derived only from stored records. Each state has its own shape (disc, ring with core, dashed ring, diamond, ringed cross, dot), so meaning never depends on colour. Used as a compact path on every ledger entry and as a vertical thread with time markers on each decision page.
- **Market Pulse** (`src/components/MarketPulse.tsx`): the overview's focal point. Large equity figure, initial equity, realised and unrealised P&L, cash and completed trades, then a performance plane drawn from real snapshots with range tabs, entry and exit markers from real trades, a hover and arrow-key read-out, source and last-update line, and a table alternative.
- **Risk Perimeter** (`src/components/RiskPerimeter.tsx`): every holding on a 0 to 10% track with the 7.5% watch mark, the 9.5% sell guard and the 10% cap. Approaching the limit changes the fill pattern and adds words, not only colour. Capital mix bar shows cash and each holding.
- **Source Constellation** (`src/components/SourceConstellation.tsx`): sources by events evaluated against current reliability, size by confidence, a thread from base trust to current score, hatched when no trade has closed yet. Selecting a source shows its recorded history and how it shaped decisions.
- **Decision Ledger**: a chronological feed of expandable entries with the news, AI interpretation, risk result, and a four-rung ladder that keeps a recommendation, a submitted order, a fill and a completed trade apart.
- **Login**: split screen with original signal-network artwork; access rules unchanged.
- **Shell**: ink sidebar with a numbered index, India and New York clocks, market-session countdown, and an automation-health indicator that pulses only while a job is actually running.

## What was not changed
Backend, data model, authentication, roles, family isolation, paper-only restriction, the trading engine and every API. No new runtime dependencies: fonts load through `next/font`, all charts and artwork are SVG and CSS.

- **Finished pages**: Operating Costs is an editorial cost report (billed to date against the same usage at list price, bar chart by day). Emails & Policy is an inbox of expandable messages with outcome shapes, a policy timeline and the active configuration. System Activity is one filterable chronological log. The owner page opens with a one-line answer and five figures. The family page carries a ruled statement of account.

## Critique and audit
- **Impeccable critique**: design review 27/40 ("acceptable, upper"), plus the detector and a browser overlay pass. Weak spots were consistency, flexibility and error recovery.
- **Fixed from it**: phone overflow on the decision page (the vertical spine becomes a collapsible one-line summary), unreadable Market Pulse on a phone (own narrow plane, trade list in words under the chart, loss exits drawn with a different shape and labelled with their P&L), a passing check listed as blocking (checks that were never evaluated because no permissible size existed are now shown as such), raw durations ("aged 63087s") written in minutes and hours, a REJECT reason that blamed the score when a hard gate was the cause, a closed trade showing days left, "healthy" shown beside failed runs without saying so, the cost chart's unlabelled second scale, day labels shifted by time zone, 10 and 10.5 px text raised to 11 and 11.5 px, low-contrast greys, side-stripe borders, kicker labels above headings, skipped heading levels, the tutorial copy that no longer matched the product, and the source view opening on the source with the most evidence.
- **axe-core 4 (WCAG 2.0 A and AA, 2.1 AA)** on the running build as the assessor: no violations on login, overview, ledger (also with a row open), risk, sources, portfolio, costs, emails, activity, owner, family and tutorial, and none with the snapshot table open. The audit found and led to fixing a light table on the dark chart panel, a link distinguished only by colour, and two contrast failures. No horizontal overflow at 390 px on the decision page, overview, ledger, risk, sources or costs.

## Verified
- 169 unit and integration tests pass, including new tests for the spine.
- Real-browser checks on the running build against the live data: every page renders without console errors on desktop and on a 390 px phone; keyboard focus is visible; the chart reads with arrow keys; range tabs, ledger expansion and constellation selection work; the assessor cannot reach the allocation editor and the public viewer cannot reach e-mails.

## Not done in this pass
- The ledger has filters but no column sorting or free-text search.
- Automated contrast checks cannot read text over gradients and the signal artwork; those areas were judged by eye.
- TanStack Table, Lucide and Motion were not added; plain CSS, SVG and small client components covered every interaction.
