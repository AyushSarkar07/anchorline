import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { buildLiveContext, integrationStatus } from '@/engine/context';
import { initialise, tick } from '@/engine/scheduler';
import { audit, recordError } from '@/lib/util';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Cloud scheduler: Vercel Cron calls this once a minute. It runs the same idempotent `tick()` as the standalone worker.
 * Every job claims its (job, time-slot) in Postgres first, so overlapping calls or a second worker never double-run anything.
 * Protected by CRON_SECRET (Vercel sends it as a Bearer token); anyone else gets 401.
 */
let ready: Promise<Awaited<ReturnType<typeof buildLiveContext>>> | null = null;
let lastReported = 0;

/** If the scheduler went quiet for >12 min during market hours, record it and e-mail an alert (once per hour). */
async function watchdog(ctx: Awaited<ReturnType<typeof buildLiveContext>>) {
  const now = ctx.now(); const st = ctx.calendar.state(now);
  if (!st.session) return;
  const from = new Date(st.session.open.getTime() - 60 * 60_000), to = new Date(st.session.close.getTime() + 30 * 60_000);
  if (now < from || now > to) return;
  const last = await ctx.db.one<{ t: Date | null }>(`SELECT max(finished_at) AS t FROM job_runs WHERE job='reconcile' AND status='ok' AND slot NOT LIKE 'demo%'`);
  const gapMin = last?.t ? (now.getTime() - new Date(last.t).getTime()) / 60000 : null;
  if (gapMin === null || gapMin <= 12) return;
  await recordError(ctx.db, 'live', 'scheduler.gap', new Error(`No scheduler tick completed for ${Math.round(gapMin)} minutes during market hours`), { gapMin }, 'warn');
  const hour = now.toISOString().slice(0, 13);
  await ctx.db.query(`INSERT INTO emails_out(mode, kind, to_addr, subject, body_text, status) SELECT 'live',$1,$2,$3,$4,'queued' WHERE NOT EXISTS (SELECT 1 FROM emails_out WHERE kind=$1)`,
    [`alert-gap-${hour}`, ctx.reportTo, 'ANCHORLINE alert: scheduler was quiet', `The ANCHORLINE scheduler did not complete a tick for ${Math.round(gapMin)} minutes during market hours (now ${now.toISOString()}). It has resumed. Mandatory exits are time-based and are checked on every tick; open positions were not abandoned. Check the Actions log at github.com/AyushSarkar07/anchorline-scheduler.`]);
}

function authorised(req: Request) {
  const secret = process.env.CRON_SECRET || ''; if (secret.length < 16) return false;
  const got = req.headers.get('authorization') || ''; const want = `Bearer ${secret}`;
  const a = Buffer.from(got), b = Buffer.from(want); return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  if (!authorised(req)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    if (!ready) ready = (async () => { const c = await buildLiveContext('live'); await initialise(c); return c; })();
    const ctx = await ready;
    if (Date.now() - lastReported > 30 * 60_000) { lastReported = Date.now(); await audit(ctx.db, 'live', 'worker', 'worker.integrations', undefined, undefined, { ...integrationStatus(), host: 'vercel-cron' }).catch(() => {}); }
    await watchdog(ctx);
    // Each external call keeps the scheduler busy for ~4 minutes, ticking every 30 s. Overlapping calls are safe: every job
    // claims its (job, slot) in Postgres first, so nothing runs twice.
    const started = Date.now(); const runs: { ran: string[]; skipped: string[] }[] = [];
    for (;;) {
      runs.push(await tick(ctx));
      if (Date.now() - started > 215_000) break;
      await new Promise(r => setTimeout(r, 30_000));
    }
    return NextResponse.json({ ok: true, ticks: runs.length, seconds: Math.round((Date.now() - started) / 1000), last: runs[runs.length - 1] });
  } catch (e) {
    ready = null;
    try { const { getDb } = await import('@/lib/db'); await recordError(await getDb(), 'live', 'cron.tick', e); } catch { /* ignore */ }
    return NextResponse.json({ ok: false, error: String((e as Error).message).slice(0, 160) }, { status: 500 });
  }
}
