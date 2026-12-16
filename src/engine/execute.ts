import type { AppContext, BrokerOrder } from '@/lib/types';
import type { Policy } from '@/lib/policy';
import { checkEntry, type RiskResult } from '@/lib/risk';
import { etDate } from '@/lib/calendar';
import { audit, recordError, uid } from '@/lib/util';
import { companyName } from '@/lib/universe';
import { reconcileOrders } from './reconcile';
import { checkEvidenceLink } from '@/lib/evidence';

/** Gather the broker + DB state the risk engine needs. Any read failure becomes `null` → risk engine fails closed. */
export async function buildRiskContext(ctx: AppContext, policy: Policy, opp: any, ev: any) {
  const now = ctx.now();
  let account = null as any; let holdings = null as any; let quote = null as any; let tradable: boolean | null = null;
  if (ctx.broker) {
    try { const a = await ctx.broker.getAccount(); account = { verified_paper: a.verified_paper, equity: a.equity, cash: a.cash, trading_blocked: a.trading_blocked }; }
    catch (e) { await recordError(ctx.db, ctx.mode, 'broker.account', e, undefined, 'warn'); }
    try { holdings = (await ctx.broker.getPositions()).map(p => ({ symbol: p.symbol, qty: p.qty, market_value: p.market_value })); }
    catch (e) { await recordError(ctx.db, ctx.mode, 'broker.positions', e, undefined, 'warn'); }
    try { quote = await ctx.broker.getQuote(opp.ticker); } catch (e) { await recordError(ctx.db, ctx.mode, 'broker.quote', e, { ticker: opp.ticker }, 'warn'); }
    try { tradable = await ctx.broker.isTradable(opp.ticker); } catch { tradable = null; }
  }
  const pend = await ctx.db.query<{ symbol: string; qty: number; est_price: number | null }>(
    `SELECT symbol, qty, est_price FROM orders WHERE mode=$1 AND purpose='entry' AND status NOT IN ('filled','canceled','cancelled','expired','rejected','done_for_day','replaced','stopped','suspended','error')`, [ctx.mode]);
  const opened = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM trades WHERE mode=$1 AND created_at >= $2 AND status NOT IN ('rejected','cancelled')`, [ctx.mode, ctx.calendar.session(etDate(now))?.open ?? now]);
  let reachable: boolean | null = null;
  if (ev?.url) { try { reachable = (await (ctx.linkCheck ?? checkEvidenceLink)(ev.url)).reachable; } catch { reachable = null; } }
  const trust = await ctx.db.one<{ score: number }>('SELECT score FROM source_stats WHERE source_id=$1 AND mode=$2', [ev.source_id, ctx.mode]);
  return {
    now, policy, calendar: ctx.calendar, account, holdings,
    pending_buy_notional: pend.reduce((s, o) => s + o.qty * (o.est_price ?? 0) * 1.005, 0),
    pending_buy_symbols: pend.map(p => p.symbol),
    opened_today: opened?.n ?? 0,
    price: { value: quote?.price ?? null, as_of: quote?.as_of ?? null, tradable },
    max_price_age_seconds: ctx.maxPriceAgeSeconds,
    evidence: { event_id: ev?.id ?? null, url: ev?.url ?? null, published_at: ev?.published_at ? new Date(ev.published_at) : null, headline: ev?.headline ?? null, reachable },
    source_trust: trust?.score ?? null,
  };
}

export async function executeEntry(ctx: AppContext, policy: Policy, policyVersion: number, opp: any, ev: any, analysis: any): Promise<{ status: string; risk: RiskResult; tradeId?: string }> {
  const rc = await buildRiskContext(ctx, policy, opp, ev);
  const risk = checkEntry(rc as any, opp.ticker);
  await ctx.db.query(`UPDATE opportunities SET risk_result=$2 WHERE id=$1`, [opp.id, JSON.stringify(risk)]);
  if (!ctx.broker || !risk.approved) {
    const why = !ctx.broker ? 'broker_not_configured' : 'risk_blocked';
    await ctx.db.query(`UPDATE opportunities SET status=$2 WHERE id=$1`, [opp.id, why]);
    await audit(ctx.db, ctx.mode, 'risk-engine', 'entry.blocked', 'opportunity', opp.id, { failed: risk.failed });
    return { status: why, risk };
  }
  const tradeId = uid('T');
  const equity = (rc.account?.equity ?? 0) as number;
  const alloc = equity > 0 ? (risk.qty * (risk.est_price ?? 0) / equity) * 100 : null;
  const scores = opp.source_trust;
  // Persist intent BEFORE contacting the broker so a crash can never lose or duplicate an order.
  await ctx.db.tx(async t => {
    await t.query(
      `INSERT INTO trades(id, mode, opportunity_id, event_id, ticker, company, status, expected_direction, target_qty, allocation_pct, risk_checks, policy_version, explanation, invalidation, headline, news_url, source_scores_at_entry)
       VALUES ($1,$2,$3,$4,$5,$6,'order_submitted','up',$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [tradeId, ctx.mode, opp.id, ev.id, opp.ticker, companyName(opp.ticker), risk.qty, alloc, JSON.stringify(risk.checks), policyVersion, analysis.thesis, analysis.invalidation, ev.headline, ev.url, JSON.stringify(scores)]);
    await t.query(
      `INSERT INTO orders(id, mode, trade_id, purpose, client_order_id, symbol, side, qty, est_price, status) VALUES ($1,$2,$3,'entry',$4,$5,'buy',$6,$7,'pending_submit')`,
      [`${tradeId}-entry`, ctx.mode, tradeId, `${tradeId}-entry`, opp.ticker, risk.qty, risk.est_price]);
    await t.query(`UPDATE opportunities SET status='order_submitted' WHERE id=$1`, [opp.id]);
    for (const sid of Object.keys(opp.contributions)) await t.query(`UPDATE source_stats SET traded = traded + 1 WHERE source_id=$1 AND mode=$2`, [sid, ctx.mode]);
  });
  await audit(ctx.db, ctx.mode, 'system', 'order.intent', 'trade', tradeId, { ticker: opp.ticker, qty: risk.qty });
  await submitPending(ctx, `${tradeId}-entry`);
  return { status: 'submitted', risk, tradeId };
}

/** Submit an order row that is in 'pending_submit' state — idempotent through client_order_id. */
export async function submitPending(ctx: AppContext, orderId: string) {
  const o = await ctx.db.one<any>('SELECT * FROM orders WHERE id=$1', [orderId]);
  if (!o || o.status !== 'pending_submit' || !ctx.broker) return;
  try {
    let bo: BrokerOrder | null = null;
    try { bo = await ctx.broker.getOrderByClientId(o.client_order_id); } catch { bo = null; }
    if (!bo) bo = await ctx.broker.submitOrder({ symbol: o.symbol, qty: Number(o.qty), side: o.side, client_order_id: o.client_order_id });
    // Record only that the broker accepted the request. Status/fills are written by reconcileOrders from the
    // broker's own order record — a successful submit call is never treated as a fill.
    await ctx.db.query(`UPDATE orders SET broker_order_id=$2, status='submitted', raw=$3, updated_at=$4 WHERE id=$1`,
      [orderId, bo.id, JSON.stringify(bo.raw ?? null), ctx.now()]);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    // Definitive client-side failure → rejected. Network/unknown → leave pending_submit; reconcile will look it up by client id.
    const definitive = /Alpaca 4\d\d|not verified as paper|insufficient|forbidden|unprocessable/i.test(msg);
    await ctx.db.query(`UPDATE orders SET status=$2, last_error=$3, updated_at=$4 WHERE id=$1`, [orderId, definitive ? 'rejected' : 'pending_submit', msg, ctx.now()]);
    await recordError(ctx.db, ctx.mode, 'broker.submit', e, { order: orderId });
    await audit(ctx.db, ctx.mode, 'system', definitive ? 'order.rejected' : 'order.submit_unknown', 'order', orderId, { error: msg });
  }
  await reconcileOrders(ctx);
}
