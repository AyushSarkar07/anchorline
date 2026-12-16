# Test report — ANCHORLINE · The Signal Ledger

Run date: 16 Dec 2026 (local). Everything below was actually executed; nothing is assumed.

## 1. Automated unit / integration tests (Vitest)
`npm test` → **72 / 72 passed** (5 files): risk engine, calendar/timezones, policy patches, scoring, source reliability, the full news→order→fill→exit→learning pipeline on a fake broker, failure paths (broker down, stale price, rejected / partial orders, restart idempotency), e-mail commands, daily reports, paper-only enforcement, session signing, family reconciliation, demo/live isolation.

## 2. Real-browser tests (Playwright CLI, `tests/browser/e2e.js`)
Run against the **production build** (`next build` + `next start`), seeded demo data, local test access codes.

| Browser | Result |
|---|---|
| Chromium (desktop 1440, tablet 820, mobile 390) | **103 / 103 passed** (also re-run after every fix round; first dev-server run was 90 / 103 and exposed the issues listed in §4) |
| Firefox | **103 / 103 passed** |
| WebKit | **Not verified.** The run stopped at login: the production build sets `Secure` session cookies, which WebKit refuses to store on plain `http://localhost`. This is an environment limit of testing over http, not an application defect over HTTPS; it was not re-run with the cookie flag relaxed. |

What the 103 checks cover: landing content and CTA; signed-out redirects (real HTTP 307) for every protected route; wrong access code; friendly 404; `/api/health` (no portfolio data); **live mode shows no demo data and no invented figures** (integrations-not-configured banner, empty states, costs “Not configured”); demo mode banner + watermark; the **8 navigation items in the specified order** and each route; **financial reconciliation from rendered figures** (equity = cash + invested; total return = (equity − 100,000) ÷ 100,000; equity − 100,000 = realised + unrealised; closed-trade rows sum to headline realised P&L); decision filter chips, text filter, empty-filter state, ascending/descending sort with `aria-sort`, keyboard sorting, CSV export download; ledger entry with the 8-step journey, all 8 evidence sections, source link, 7 score factors, ≥15 risk checks, SIMULATED label, entry-vs-after source scores; not-found for a missing entry; sources / emails (policy v2, rejected conflict, ignored unauthorised) / risk pages; **role separation** (Anand cannot open /ops, /ledger or /family; family cannot open /ops, /portfolio or /owner); **family isolation** (fam-01 sees only Family 01, query-string `id`/`family` ignored, no other family id/name in the HTML, forged cookie rejected, fam-01 code cannot sign in as fam-02); **family numbers** (initial capital = 100,000 ÷ 14; current value = demo equity ÷ 14; placeholder allocation disclosed); no page-level horizontal overflow on 9 pages × 3 viewports; browser console errors and failed requests on every step (the only entry is the intentional 404 probe).

Screenshots (36 pages/viewports) are in `test-screenshots/` and were opened and inspected.

## 3. Design review (Impeccable)
* `critique`: two isolated sub-agents (A design review, B detector + browser evidence). A scored the pre-polish UI **25 / 40** and called the content authored but the chrome generic; B found a real layout overflow, an invisible login wordmark, contrast and tap-target failures.
* `impeccable detect` on `src/app` and `src/components` after polish: **0 errors / 0 anti-patterns**; 113 *advisory* notes remain (literal colours, font sizes and radii in `globals.css` not yet itemised in `DESIGN.md`). Treated as documentation drift, not defects.
* Post-polish re-measurement (mobile 390): no interactive element under 24 px on `/ops`, `/ops/ledger`, `/ops/portfolio`, `/owner`.
* Not re-run after polish: a second full critique score. The pre-polish 25/40 is the only recorded score.

## 4. Defects found by testing, and fixed
| # | Defect | Fix |
|---|---|---|
| 1 | Ops pages overflowed horizontally (tablet/mobile, and `/ops/sources` even at 1440): grid track grew to the widest table | `minmax(0,1fr)` grid, `min-width:0`, scroll wrappers |
| 2 | Protected pages redirected client-side after streaming a skeleton (URL stayed on the protected path) | `src/proxy.ts` now answers a real 307 before rendering; page-level `requireRole` kept as defence in depth |
| 3 | Login wordmark white-on-ivory (1.13:1) | navy in cards; error keeps the chosen view and family id; `role="alert"` |
| 4 | Chart axis exaggerated a −0.08 % move; axis title collided with tick labels; no data alternative | ±0.75 % minimum band, wider gutter, point tooltips, “show data as table” |
| 5 | “WATCH” / “estimated” pill contrast 3.4:1 | darker amber text |
| 6 | Tap targets 14–15 px high (table links, header links); mobile nav 36 px | padded to ≥ 24 px, 44 px on touch/mobile |
| 7 | `/owner` and `/family` had no `<main>`/skip link | landmarks + skip link |
| 8 | Overview had no “night in review” answer; dead automation table took 400 px | one-sentence summary (anchored to latest recorded activity), collapsed workflow detail |
| 9 | Phone: table columns collapsed to one word per line; chart labels unreadable; /owner overflowed after the first fix | min-width tables inside scroll regions; chart plot scrolls at ≥ 640 px; `minmax(0,1fr)` stacks |
| 10 | “-$0.00”, “1 open positions”, UTC deadline in an IST UI, demo sessions shown as “upcoming” | formatting/pluralisation/IST/demo-coverage fixes |

## 5. Outstanding issues (not fixed, or not verifiable here)
1. **Live integrations unverified** — Alpaca fills, Anthropic calls, SMTP/IMAP need your credentials. The live dashboard correctly shows “not configured” and trades nothing until they exist.
2. **Worker not deployed**; Docker is not installed on this machine, so `Dockerfile.worker` has not been built or run. The worker itself was run once locally (`npm run once`) and failed closed as designed.
3. **WebKit/Safari** not browser-tested (see §2).
4. **Mobile tables** scroll horizontally inside their frame instead of reflowing to cards.
5. Local test access codes live in `.env.local` (git-ignored). Production needs its own `SESSION_SECRET` and codes; the login page advertises demo codes only when `DEMO_ACCESS=1`.
6. `tests/lib.test.ts` contains deliberately fake key-shaped strings for the log-redaction test; a naive secret scanner will flag them.
7. The folder is not a git repository yet (`git init` + first commit is yours to do before pushing).
8. A 3D asset stage was skipped (no supplied image or meaningful brand object; a 3D model of finance imagery would be decoration).
