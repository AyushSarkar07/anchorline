import type { AppContext } from '@/lib/types';
import type { Policy } from '@/lib/policy';
import { exitDue } from '@/lib/risk';
import { audit, recordError } from '@/lib/util';
import { reconcileOrders } from './reconcile';
import { submitPending } from './execute';

export interface ExitSummary { checked: number; exits_started: number; exceptions: number; cancelled_entries: number }

/**
 * Close every position before its three-trading-day deadline. Independent of news/LLM jobs.
 * Failed exits stay 'closing', every attempt is recorded, and a stakeholder alert e-mail is queued.
 */
export async function runExits(ctx: AppContext, policy: Policy): Promise<ExitSummary> {
  const sum: ExitSummary = { checked: 0, exits_started: 0, exceptions: 0, cancelled_entries: 0 };
  if (!ctx.broker) return sum;
  await reconcileOrders(ctx);
  const now = ctx.now();
  const trades = await ctx.db.query<any>(`SELECT * FROM trades WHERE mode=$1 AND status IN ('open','partially_filled','closing') AND entry_qty > 0`, [ctx.mode]);
  let equity: number | null = null; const mv = new Map<string, number>();
  try { equity = (await ctx.broker.getAccount()).equity; for (const p of await ctx.broker.getPositions()) mv.set(p.symbol, p.market_value); } catch { /* the exposure guard needs both; exits must not depend on it */ }
  for (const t of trades) {
    sum.checked++;
    try {
      let last: number | null = null;
      try { last = (await ctx.broker.getQuote(t.ticker))?.price ?? null; } catch { /* exits must not depend on quotes */ }
      const verdict = exitDue({ now, policy, calendar: ctx.calendar, deadline_at: new Date(t.deadline_at), entry_price: Number(t.entry_price), last_price: last, exposure_pct: equity && mv.has(t.ticker) ? (mv.get(t.ticker)! / equity) * 100 : null });
      if (!verdict.due) continue;

      const working = await ctx.db.query<any>(`SELECT * FROM orders WHERE trade_id=$1 AND status NOT IN ('filled','canceled','cancelled','expired','rejected','done_for_day','replaced','stopped','suspended','error')`, [t.id]);
      // cancel a still-working entry remainder so we never build position while exiting
      for (const w of working.filter((o: any) => o.purpose === 'entry')) {
        if (w.broker_order_id) { try { await ctx.broker.cancelOrder(w.broker_order_id); sum.cancelled_entries++; } catch (e) { await recordError(ctx.db, ctx.mode, 'broker.cancel', e, { order: w.id }, 'warn'); } }
      }
      const exitWorking = working.filter((o: any) => o.purpose === 'exit');
      const stuck = exitWorking.some((o: any) => now.getTime() - new Date(o.submitted_at).getTime() > 5 * 60_000);
      if (exitWorking.length && !stuck) continue; // an exit is already working
      if (stuck) for (const w of exitWorking) { if (w.broker_order_id) { try { await ctx.broker.cancelOrder(w.broker_order_id); } catch { /* may already be done */ } } }
      await reconcileOrders(ctx);
      const fresh = await ctx.db.one<any>('SELECT * FROM trades WHERE id=$1', [t.id]);
      if (!fresh || fresh.status === 'closed') continue;
      const remaining = Number(fresh.entry_qty) - Number(fresh.exit_qty);
      if (remaining <= 0) continue;

      const prior = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE trade_id=$1 AND purpose='exit'`, [t.id]);
      const attempt = (prior?.n ?? 0) + 1;
      const orderId = `${t.id}-exit-${attempt}`;
      await ctx.db.query(
        `INSERT INTO orders(id, mode, trade_id, purpose, client_order_id, symbol, side, qty, est_price, status, attempts) VALUES ($1,$2,$3,'exit',$1,$4,'sell',$5,$6,'pending_submit',$7)`,
        [orderId, ctx.mode, t.id, t.ticker, remaining, last, attempt]);
      await ctx.db.query(`UPDATE trades SET status='closing', exit_reason=$2, updated_at=$3 WHERE id=$1`, [t.id, verdict.reason ?? 'deadline', ctx.now()]);
      await audit(ctx.db, ctx.mode, 'system', 'exit.started', 'trade', t.id, { reason: verdict.reason, attempt, detail: verdict.detail });
      sum.exits_started++;
      await submitPending(ctx, orderId);
      const after = await ctx.db.one<any>('SELECT status FROM orders WHERE id=$1', [orderId]);
      if (after && ['rejected', 'pending_submit', 'canceled', 'cancelled', 'expired'].includes(after.status) && (verdict.urgent || attempt >= 2 || verdict.reason === 'deadline')) {
        sum.exceptions++;
        await raiseExitException(ctx, t, attempt, after.status);
      }
    } catch (e) {
      sum.exceptions++;
      await recordError(ctx.db, ctx.mode, 'exits', e, { trade: t.id });
      await raiseExitException(ctx, t, -1, (e instanceof Error ? e.message : String(e)).slice(0, 200));
    }
  }
  return sum;
}

async function raiseExitException(ctx: AppContext, t: any, attempt: number, why: string) {
  await audit(ctx.db, ctx.mode, 'system', 'exit.exception', 'trade', t.id, { attempt, why });
  const day = ctx.now().toISOString().slice(0, 13); // at most one alert per trade per hour
  const subject = `⚠ ANCHORLINE exit exception: ${t.ticker} (${t.id})`;
  const body = `A mandatory exit could not be completed.\n\nTrade ${t.id} (${t.ticker}), deadline ${new Date(t.deadline_at).toISOString()}.\nAttempt ${attempt}: ${why}\nThe system will keep retrying safely; every attempt is recorded in the ledger.`;
  await ctx.db.query(`INSERT INTO emails_out(mode, kind, to_addr, subject, body_text, status, report_date) SELECT $5,$1,$2,$3,$4,'queued',NULL WHERE NOT EXISTS (SELECT 1 FROM emails_out WHERE kind=$1)`, [`alert-exit-${t.id}-${day}`, ctx.reportTo, subject, body, ctx.mode]);
}
