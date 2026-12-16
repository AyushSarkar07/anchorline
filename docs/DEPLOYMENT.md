# Deployment

Two deployables share one Postgres:

| Piece | Where | Why |
|---|---|---|
| Dashboard (Next.js) | Vercel | stateless, public link for the assessors |
| Worker (`npm run worker`) | Railway / Fly.io / Render / any VM with Docker | must be a **continuous process**; serverless functions terminate and would stop trading |
| Database | Supabase (Postgres) | persistence + the recovery story |

## 1 · Database
1. Create a Supabase project. Copy the **pooler** connection string → `DATABASE_URL`.
2. `DATABASE_URL=… npm run migrate` (applies `db/migrations/*.sql`; idempotent).

## 2 · Worker (do this first — the US session opens 8:00 PM IST)
```bash
docker build -f Dockerfile.worker -t anchorline-worker .
docker run -d --restart=always --env-file .env -p 8080:8080 anchorline-worker
```
Railway/Fly/Render: point at this repo, use `Dockerfile.worker`, set the env vars from `.env.example`, and use `/healthz` as the health check. One instance is recommended (extra instances are safe — job slots and client order ids are idempotent — but unnecessary).
Required env: `DATABASE_URL, ALPACA_KEY_ID, ALPACA_SECRET_KEY, ANTHROPIC_API_KEY, SMTP_*, IMAP_*, SEC_USER_AGENT`. Without a credential the matching capability **fails closed** and is flagged on the dashboard.

## 3 · Dashboard
```bash
vercel link && vercel env add DATABASE_URL SESSION_SECRET KARTHIK_CODE ANAND_CODE FAMILY_CODES …
vercel --prod
```
The dashboard needs only `DATABASE_URL`, the access-code variables and (optionally) the cost variables. It does **not** need the Alpaca/Anthropic/SMTP secrets. Never set `DEMO_ACCESS=1` unless you want the demo codes to work on that deployment.

## 4 · Verify the live link (incognito)
`/login` loads → sign in → `/ops` shows integration status, automation table and (after the first tick) “last success” times → `/api/health` reports `ok:true` and the integration flags → `/owner` and `/family` load for their own codes only; `/ops` redirects Anand and family users.

## 5 · Recovery strategy
* **State is entirely in Postgres.** The worker holds nothing in memory that matters.
* **Backups**: Supabase daily backups (Pro) or `pg_dump "$DATABASE_URL" > anchorline-$(date +%F).sql` before/after every session (cron it from the worker host).
* **Crash mid-order**: intent is written before the broker call; on restart `submitPending` looks the order up by `client_order_id` (no duplicate), and `reconcileOrders` re-syncs fills.
* **Worker down past an exit deadline**: on restart `exitDue` marks the position *urgent/overdue* and exits at the first open; an alert e-mail is queued and the overdue state is visible on the Owner/Risk pages.
* **Broker/API outage**: calls retry with backoff; the risk engine refuses new entries while account state, positions or quotes are unavailable.
* **Restore**: create a fresh Postgres, `psql < dump.sql`, point `DATABASE_URL` at it, restart the worker; compare with the Alpaca account (positions are the source of truth for holdings).

## Current deployment state (16 Dec 2026)
* Dashboard: Vercel project `anchorline`, public alias https://anchorline-beryl.vercel.app
* Database: Neon Postgres provisioned through the Vercel marketplace (`anchorline-db`), schema applied, default policy, sources and 14 placeholder family rows created, plus the watermarked DEMO replay.
* Access: `SESSION_SECRET`, `KARTHIK_CODE`, `ANAND_CODE`, `FAMILY_CODES` are set as sensitive production variables. The codes are in the git-ignored `.access-codes.local.txt`.
* Worker: running as a local process (`npm run worker`) against the Neon database; it needs a permanent host (see above) and the Alpaca, Anthropic, mailbox and SEC credentials, which only the account owner can supply. Until they exist it fails closed.
