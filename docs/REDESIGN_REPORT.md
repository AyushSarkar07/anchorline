# The Signal Observatory: redesign report

Branch `redesign-observatory`. The live production site is unchanged until this branch is merged and deployed.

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

## Verified
- 169 unit and integration tests pass, including new tests for the spine.
- Real-browser checks on the running build against the live data: every page renders without console errors on desktop and on a 390 px phone with no horizontal overflow; keyboard focus is visible; the chart reads with arrow keys; range tabs, ledger expansion and constellation selection work; the assessor cannot reach the allocation editor and the public viewer cannot reach e-mails.

## Not done in this pass
- Operating Costs, Emails & Policy, System Activity and the family statement inherit the new type, colour and table styles but have not had their own bespoke layouts.
- The Impeccable critique step and a full axe-style audit were not run; accessibility was checked by hand (focus order and visibility, labels, text alternatives, reduced-motion).
- TanStack Table, Lucide and Motion were not added; plain CSS, SVG and small client components covered every interaction.
