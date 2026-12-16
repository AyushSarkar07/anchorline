import type { AppContext } from '@/lib/types';
import { getActivePolicy } from '@/lib/policy';
import { etDate } from '@/lib/calendar';
import { audit, recordError } from '@/lib/util';
import { learnFromClosedTrade } from './learn';

const TERMINAL = new Set(['filled', 'canceled', 'cancelled', 'expired', 'rejected', 'done_for_day', 'replaced', 'stopped', 'suspended', 'error']);
const PENDING_LOOKUP_GRACE_MS = 3 * 60_000;

/**
 * Pull the *actual* broker state for every working order and update orders, fills and trades.
 * An order is never treated as done because the submit call succeeded — only a broker-reported fill counts.
 */
export async function reconcileOrders(ctx: AppContext): Promise<{ checked: number; updated: number }> {
  if (!ctx.broker) return { checked: 0, updated: 0 };
  const rows = await ctx.db.query<any>(
    `SELECT * FROM orders WHERE mode=$1 AND status NOT IN ('filled','canceled','cancelled','expired','rejected','done_for_day','replaced','stopped','suspended','error') ORDER BY submitted_at`, [ctx.mode]);
  let updated = 0;
  for (const o of rows) {
    try {
      let bo = o.broker_order_id ? await ctx.broker.getOrder(o.broker_order_id) : await ctx.broker.getOrderByClientId(o.client_order_id);
      if (!bo) {
        // never reached the broker (e.g. network error during submit) — give it a grace period, then mark rejected
        if (!o.broker_order_id && ctx.now().getTime() - new Date(o.submitted_at).getTime() > PENDING_LOOKUP_GRACE_MS) {
          await ctx.db.query(`UPDATE orders SET status='rejected', last_error='Order never reached broker', updated_at=$2 WHERE id=$1`, [o.id, ctx.now()]);
          await applyOrderState(ctx, { ...o, status: 'rejected' }, 0, null);
          updated++;
        }
        continue;
      }
      const prevFilled = Number(o.filled_qty);
      const delta = bo.filled_qty - prevFilled;
      const changed = bo.status !== o.status || delta !== 0 || !o.broker_order_id;
      if (!changed) continue;
      await ctx.db.tx(async t => {
        await t.query(`UPDATE orders SET broker_order_id=$2, status=$3, filled_qty=$4, avg_fill_price=$5, raw=$6, updated_at=$7 WHERE id=$1`,
          [o.id, bo!.id, bo!.status, bo!.filled_qty, bo!.filled_avg_price, JSON.stringify(bo!.raw ?? null), ctx.now()]);
        if (delta > 0 && bo!.filled_avg_price) await t.query(`INSERT INTO fills(order_id, qty, price, at) VALUES ($1,$2,$3,$4)`, [o.id, delta, bo!.filled_avg_price, bo!.filled_at ? new Date(bo!.filled_at) : ctx.now()]);
      });
      await applyOrderState(ctx, { ...o, status: bo.status }, bo.filled_qty, bo.filled_avg_price, bo.filled_at ? new Date(bo.filled_at) : undefined);
      updated++;
    } catch (e) { await recordError(ctx.db, ctx.mode, 'reconcile', e, { order: o.id }, 'warn'); }
  }
  return { checked: rows.length, updated };
}

async function applyOrderState(ctx: AppContext, o: any, filledQty: number, avgPrice: number | null, filledAt?: Date) {
  const trade = await ctx.db.one<any>('SELECT * FROM trades WHERE id=$1', [o.trade_id]);
  if (!trade) return;
  const terminal = TERMINAL.has(String(o.status).toLowerCase());
  const at = filledAt ?? ctx.now();
  if (o.purpose === 'entry') {
    if (filledQty > 0 && avgPrice) {
      const day = etDate(at);
      const pol = await getActivePolicy(ctx.db, ctx.mode);
      const deadline = ctx.calendar.isTradingDay(day) ? ctx.calendar.exitDeadline(day, pol.config.hold_trading_days) : null;
      const full = filledQty >= Number(trade.target_qty) || terminal;
      let alloc = trade.allocation_pct;
      try { const a = await ctx.broker!.getAccount(); if (a.equity > 0) alloc = (filledQty * avgPrice / a.equity) * 100; } catch { /* keep estimate */ }
      await ctx.db.query(
        `UPDATE trades SET entry_qty=$2, entry_price=$3, entry_at=COALESCE(entry_at,$4), entry_day=COALESCE(entry_day,$5), deadline_at=COALESCE(deadline_at,$6), allocation_pct=$7, status=$8, updated_at=$9 WHERE id=$1 AND status IN ('order_submitted','partially_filled','open')`,
        [trade.id, filledQty, avgPrice, at, day, deadline, alloc, full ? 'open' : 'partially_filled', ctx.now()]);
      await ctx.db.query(`UPDATE opportunities SET status=$2 WHERE id=$1`, [trade.opportunity_id, full ? 'open' : 'partially_filled']);
      if (full) await audit(ctx.db, ctx.mode, 'broker', 'entry.filled', 'trade', trade.id, { qty: filledQty, price: avgPrice });
    } else if (terminal) {
      const st = String(o.status).toLowerCase() === 'rejected' ? 'rejected' : 'cancelled';
      await ctx.db.query(`UPDATE trades SET status=$2, updated_at=$3 WHERE id=$1 AND status='order_submitted'`, [trade.id, st, ctx.now()]);
      await ctx.db.query(`UPDATE opportunities SET status=$2 WHERE id=$1`, [trade.opportunity_id, st === 'rejected' ? 'order_rejected' : 'order_cancelled']);
      await audit(ctx.db, ctx.mode, 'broker', `entry.${st}`, 'trade', trade.id, { status: o.status });
    }
    return;
  }
  // ----- exit order -----
  if (filledQty > 0 && avgPrice) {
    // aggregate all exit orders for the trade
    const ex = await ctx.db.one<{ qty: number; notional: number }>(`SELECT COALESCE(SUM(filled_qty),0) AS qty, COALESCE(SUM(filled_qty*avg_fill_price),0) AS notional FROM orders WHERE trade_id=$1 AND purpose='exit'`, [trade.id]);
    const exitQty = Number(ex?.qty ?? 0); const exitPx = exitQty > 0 ? Number(ex!.notional) / exitQty : avgPrice;
    const done = exitQty >= Number(trade.entry_qty) - 1e-9;
    if (done) {
      const pnl = (exitPx - Number(trade.entry_price)) * Number(trade.entry_qty);
      const ret = (exitPx / Number(trade.entry_price) - 1) * 100;
      const supported = ret > 0;
      await ctx.db.query(
        `UPDATE trades SET status='closed', exit_qty=$2, exit_price=$3, exit_at=$4, realised_pnl=$5, return_pct=$6, thesis_correct=$7, updated_at=$8 WHERE id=$1 AND status <> 'closed'`,
        [trade.id, exitQty, exitPx, at, pnl, ret, supported, ctx.now()]);
      await ctx.db.query(`UPDATE opportunities SET status='closed' WHERE id=$1`, [trade.opportunity_id]);
      await audit(ctx.db, ctx.mode, 'broker', 'exit.filled', 'trade', trade.id, { qty: exitQty, price: exitPx, pnl });
      await learnFromClosedTrade(ctx, trade.id);
    } else {
      await ctx.db.query(`UPDATE trades SET exit_qty=$2, exit_price=$3, status='closing', updated_at=$4 WHERE id=$1`, [trade.id, exitQty, exitPx, ctx.now()]);
    }
  } else if (terminal) {
    // exit order died unfilled → back to open/closing so the exit engine retries; keep a visible exception trail
    await ctx.db.query(`UPDATE trades SET status='closing', updated_at=$2 WHERE id=$1 AND status IN ('open','closing')`, [trade.id, ctx.now()]);
    await audit(ctx.db, ctx.mode, 'broker', 'exit.failed', 'trade', trade.id, { status: o.status, order: o.id });
  }
}
