import type { AppContext } from '@/lib/types';
import { ensureDefaultPolicy, getActivePolicy } from '@/lib/policy';
import { etDate, zonedToUtc } from '@/lib/calendar';
import { ensureFixedCosts } from '@/lib/costs';
import { recordError, safeJson } from '@/lib/util';
import { syncSources } from './sources';
import { ensureFamilies } from '@/lib/families';
import { runIngest } from './ingest';
import { runAnalysis } from './analyze';
import { runDecisions } from './decide';
import { reconcileOrders } from './reconcile';
import { runExits } from './exits';
import { takeSnapshot } from './snapshot';
import { runEmailIngest } from './emailcmd';
import { sendDailyReport, flushOutbox } from './report';

type When = 'always' | 'market_open' | 'trading_day';
export interface JobDef { name: string; everyMs: number; when: When; run: (ctx: AppContext) => Promise<unknown> }

const reportLeadMin = () => Number(process.env.REPORT_LEAD_MINUTES ?? 30);

/** Independent workflows — each is isolated so a failure in one never blocks position monitoring or exits. */
export const JOBS: JobDef[] = [
  { name: 'exits', everyMs: 2 * 60_000, when: 'market_open', run: async ctx => runExits(ctx, (await getActivePolicy(ctx.db, ctx.mode)).config) },
  { name: 'reconcile', everyMs: 60_000, when: 'always', run: ctx => reconcileOrders(ctx) },
  { name: 'email_ingest', everyMs: 2 * 60_000, when: 'always', run: ctx => runEmailIngest(ctx) },
  { name: 'news_ingest', everyMs: 5 * 60_000, when: 'always', run: async ctx => runIngest(ctx, (await getActivePolicy(ctx.db, ctx.mode)).config) },
  { name: 'analysis', everyMs: 5 * 60_000, when: 'always', run: async ctx => runAnalysis(ctx, (await getActivePolicy(ctx.db, ctx.mode)).config) },
  { name: 'decisions', everyMs: 5 * 60_000, when: 'market_open', run: async ctx => { const p = await getActivePolicy(ctx.db, ctx.mode); return runDecisions(ctx, p.config, p.version); } },
  { name: 'snapshot', everyMs: 10 * 60_000, when: 'market_open', run: ctx => takeSnapshot(ctx) },
  { name: 'outbox', everyMs: 2 * 60_000, when: 'always', run: ctx => flushOutbox(ctx) },
  { name: 'costs', everyMs: 60 * 60_000, when: 'always', run: ctx => ensureFixedCosts(ctx.db, ctx.mode, ctx.now()) },
];

function slotOf(name: string, everyMs: number, now: Date) { return `${name}:${Math.floor(now.getTime() / everyMs)}`; }

/** Atomically claim a (job, slot) so duplicate workers / restarts can never run the same slot twice. */
async function claim(ctx: AppContext, job: string, slot: string): Promise<number | null> {
  const r = await ctx.db.query<{ id: number }>(
    `INSERT INTO job_runs(job, slot, status, started_at) VALUES ($1,$2,'running',$3) ON CONFLICT (job, slot) DO NOTHING RETURNING id`, [job, `${ctx.mode === 'demo' ? 'demo-' : ''}${slot}`, ctx.now()]);
  return r[0]?.id ?? null;
}
async function finish(ctx: AppContext, id: number, status: 'ok' | 'skipped' | 'failed', detail?: unknown, error?: string) {
  await ctx.db.query(`UPDATE job_runs SET status=$2, finished_at=$3, detail=$4, error=$5 WHERE id=$1`, [id, status, ctx.now(), detail === undefined ? null : safeJson(detail), error ?? null]);
}

export async function initialise(ctx: AppContext) {
  await ensureDefaultPolicy(ctx.db, ctx.now(), ctx.mode);
  await syncSources(ctx);
  await ensureFamilies(ctx.db);
  // Prefer the broker's own calendar for the pilot window when available
  if (ctx.broker) {
    try {
      const cal = await ctx.broker.getCalendar('2026-12-01', '2027-01-15');
      if (cal) ctx.calendar.setOverride({ from: '2026-12-01', to: '2027-01-15' }, cal.map(c => {
        const [oh, om] = c.open.split(':').map(Number); const [ch, cm] = c.close.split(':').map(Number);
        return { date: c.date, open: zoned(c.date, oh, om), close: zoned(c.date, ch, cm), early: ch < 16 };
      }));
    } catch (e) { await recordError(ctx.db, ctx.mode, 'calendar.sync', e, undefined, 'warn'); }
  }
}
const zoned = (d: string, h: number, m: number) => zonedToUtc(d, h, m);

/** One scheduler tick: runs every job that is due. Safe to call as often as you like. */
export async function tick(ctx: AppContext): Promise<{ ran: string[]; skipped: string[] }> {
  const now = ctx.now();
  // A process that died mid-job (restart, timeout) leaves its slot 'running'. Mark those abandoned so the log tells the truth.
  await ctx.db.query(`UPDATE job_runs SET status='failed', finished_at=$1, error='abandoned: process stopped before the job finished' WHERE status='running' AND started_at < $2`, [now, new Date(now.getTime() - 10 * 60_000)]);
  const st = ctx.calendar.state(now);
  const ran: string[] = []; const skipped: string[] = [];
  for (const j of JOBS) {
    const slot = slotOf(j.name, j.everyMs, now);
    const gate = j.when === 'market_open' ? st.state === 'open' : j.when === 'trading_day' ? !!st.session : true;
    if (!gate) continue; // not recorded as a run: the job simply isn't due
    const id = await claim(ctx, j.name, slot);
    if (id === null) continue;
    try {
      const detail = await j.run(ctx);
      await finish(ctx, id, 'ok', detail);
      ran.push(j.name);
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await finish(ctx, id, 'failed', undefined, msg);
      await recordError(ctx.db, ctx.mode, `job:${j.name}`, e);
      skipped.push(j.name);
    }
  }
  await runDailyReportJob(ctx, ran, skipped);
  // closing snapshot after the bell
  if (st.state === 'post' && st.session) {
    const id = await claim(ctx, 'snapshot-close', `snapshot-close:${st.date}`);
    if (id !== null) { try { await finish(ctx, id, (await takeSnapshot(ctx)) ? 'ok' : 'skipped'); ran.push('snapshot-close'); } catch (e) { await finish(ctx, id, 'failed', undefined, String(e).slice(0, 200)); } }
  }
  return { ran, skipped };
}

/** Daily report: due `REPORT_LEAD_MINUTES` before the US open on every trading day, until the close. Retries failed sends. */
async function runDailyReportJob(ctx: AppContext, ran: string[], skipped: string[]) {
  const now = ctx.now(); const st = ctx.calendar.state(now);
  if (!st.session) return;
  const due = new Date(st.session.open.getTime() - reportLeadMin() * 60_000);
  if (now < due || now > st.session.close) return;
  const slot = `daily-report:${st.date}`;
  const prior = await ctx.db.one<any>(`SELECT status FROM emails_out WHERE mode=$2 AND kind='daily-report' AND report_date=$1`, [st.date, ctx.mode]);
  if (prior?.status === 'sent') return;
  // retry failures at most every 5 minutes, using a rolling slot
  const id = await claim(ctx, 'daily_report', `${slot}:${Math.floor(now.getTime() / (5 * 60_000))}`);
  if (id === null) return;
  try {
    const r = await sendDailyReport(ctx, st.date);
    await finish(ctx, id, r === 'queued_failed' ? 'failed' : 'ok', { result: r }, r === 'queued_failed' ? 'report not delivered yet; will retry' : undefined);
    (r === 'queued_failed' ? skipped : ran).push('daily_report');
  } catch (e) { await finish(ctx, id, 'failed', undefined, String(e).slice(0, 200)); await recordError(ctx.db, ctx.mode, 'job:daily_report', e); skipped.push('daily_report'); }
}

export async function lastSuccess(ctx: AppContext) {
  return ctx.db.query<{ job: string; at: Date; status: string }>(
    `SELECT job, MAX(finished_at) AS at, 'ok' AS status FROM job_runs WHERE status='ok' GROUP BY job ORDER BY job`);
}
export { etDate };
