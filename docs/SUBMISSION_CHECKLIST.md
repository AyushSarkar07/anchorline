# Submission checklist — what only YOU can do

**Deadline: 16 Dec 2026, 11:59 PM IST.** The US session opens at **8:00 PM IST** — the worker should be running before then to capture tonight's session.

## A. Accounts & keys (nothing below is in the repo; never paste keys into chat, README, the dashboard or the video)
- [ ] **Alpaca paper account** → API Keys (Paper) → `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`. Confirm balance $100,000.
- [ ] **Anthropic API key** (Console, not Claude Code) → `ANTHROPIC_API_KEY`; optionally set `LLM_PRICE_IN_PER_MTOK` / `LLM_PRICE_OUT_PER_MTOK` so token cost is shown as an *estimate*.
- [ ] **Mailbox** the system sends from and reads (SMTP/IMAP, e.g. Gmail app password) → `SMTP_*`, `IMAP_*`, `MAIL_FROM`. Reports go to `squad_1@pg27.mesaschool.co`.
- [ ] `SEC_USER_AGENT` = “Org name + your real e-mail” (SEC rule).
- [ ] **Supabase** project → `DATABASE_URL` → `npm run migrate`.

## B. Deploy
- [ ] Worker container running 24/7 (see docs/DEPLOYMENT.md); `/healthz` is green.
- [ ] Dashboard on Vercel with `DATABASE_URL`, `SESSION_SECRET` (32+ random chars), `KARTHIK_CODE`, `ANAND_CODE`, `FAMILY_CODES`.
- [ ] Open the live URL in an **incognito** window: login works, `/ops` shows “configured” for all four integrations, `/api/health` → `ok:true`.
- [ ] Send a test e-mail from the permitted address (“set minimum score to 0.62”) and confirm: a policy version appears under *Emails & Policy* and you get a confirmation reply. Then restore it.
- [ ] Confirm the first daily report arrived at `squad_1@pg27.mesaschool.co`.

## C. Data you must supply
- [ ] Real **family allocation percentages** → CSV `family_id,name,allocation_pct` (14 rows totalling 100) → `npm run families:load -- file.csv`. Until then family views are labelled placeholder.
- [ ] Optional daily cost figures: `HOSTING_DAILY_USD`, `DATABASE_DAILY_USD`, `NEWS_DATA_DAILY_USD`, `EMAIL_DAILY_USD` (otherwise shown as “Not configured”).

## D. Submission form (I cannot submit it for you)
- [ ] Live dashboard link
- [ ] GitHub repo link (make sure `.env*` is not committed; `git log -p | grep -iE "sk-ant|PK[A-Z0-9]{18}"` should be empty)
- [ ] Alpaca **paper** key pair — **via the designated form only**
- [ ] The e-mail address the system sends from and reads
- [ ] Demo video (use docs/DEMO_SCRIPT.md)
- [ ] Claude conversation history is required for MRS #4 (separate assessment, 23 Dec) — not for this build unless the brief says so; check the brief PDF.

## Reviewer access (no login)
`https://anchorline-beryl.vercel.app/review` opens a **read-only** session for assessors with no access code. It shows the overview, Decision Ledger, portfolio, source intelligence, risk monitor, operating costs, the owner view and one clearly-labelled sample family. It never shows e-mail contents, the audit trail or the allocation editor, and it cannot change anything. Turn it off by deleting the `PUBLIC_REVIEW` variable in Vercel and redeploying.

**Assessor audit view (code).** For assessors who want e-mail contents and the audit trail, give them the *assessor* code, never Karthik's. Sign in at `/login` with the view "Assessor, read-only audit view". It reads everything Karthik reads and changes nothing. The code is `AUDITOR_CODE` (Vercel production env). Your private notes with the code are in `submission-notes.local.md` (git-ignored).

## E. Things to say honestly if asked
- Sessions 14 and 15 Dec happened before the system existed; they are disclosed, not backfilled.
- The 20-trade target depends on how many qualifying events occur in the remaining sessions; the system never forces trades.
- The demo environment uses a simulated broker/LLM/fixture news and is watermarked; it never counts toward the pilot.
