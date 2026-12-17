import type { Db } from './db';
import type { Mode } from './types';
import { FIXED_RULES } from './policy';

export interface ProofCheck { key: string; label: string; rule: string; ok: boolean; now: string; ever: string }
export interface ComplianceProof { asOf: Date | null; snapshots: number; checks: ProofCheck[]; passing: number }

/**
 * Re-derives every fixed rule from the stored records (broker snapshots, orders, trades), not from what the engine
 * intended. Each row reports the value NOW and the worst value EVER seen, so "0 breaches" means none was ever recorded
 * in the data, not merely that nothing is wrong this minute. Pure reads; no state of its own to drift.
 */
export async function complianceProof(db: Db, mode: Mode, now = new Date()): Promise<ComplianceProof> {
  const [agg, last, untracked, unlinked, openLate, closedLate, held] = await Promise.all([
    db.one<any>(`SELECT COUNT(*)::int AS n, MAX(max_exposure_pct) AS worst_exp, MIN(cash) AS worst_cash FROM portfolio_snapshots WHERE mode=$1`, [mode]),
    db.one<any>(`SELECT at, cash, max_exposure_pct, positions FROM portfolio_snapshots WHERE mode=$1 ORDER BY at DESC LIMIT 1`, [mode]),
    db.query<any>(`SELECT COUNT(*)::int AS n FROM trades t WHERE t.mode=$1 AND t.status IN ('open','partially_filled','closing') AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.trade_id=t.id AND o.purpose='entry' AND o.broker_order_id IS NOT NULL)`, [mode]),
    db.query<any>(`SELECT COUNT(*)::int AS n FROM trades t WHERE t.mode=$1 AND t.status NOT IN ('cancelled','rejected') AND (t.news_url IS NULL OR t.news_url='' OR t.event_id IS NULL)`, [mode]),
    db.query<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode=$1 AND status IN ('open','partially_filled','closing') AND deadline_at < $2`, [mode, now]),
    db.query<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode=$1 AND status='closed' AND exit_at > deadline_at`, [mode]),
    db.query<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode=$1 AND status='closed'`, [mode]),
  ]);
  const n = Number(agg?.n ?? 0); const cap = FIXED_RULES.MAX_STOCK_PCT;
  const worstExp = agg?.worst_exp == null ? null : Number(agg.worst_exp); const worstCash = agg?.worst_cash == null ? null : Number(agg.worst_cash);
  const nowExp = last?.max_exposure_pct == null ? null : Number(last.max_exposure_pct); const nowCash = last?.cash == null ? null : Number(last.cash);
  const heldSyms = new Set<string>(((last?.positions ?? []) as any[]).map(p => String(p.symbol)));
  // A snapshot is a photograph: compare it with the trades that were open AT THAT MOMENT, not with the trades open now.
  // Otherwise a position sold a minute after the snapshot would look like a broker position with no trade.
  const open = last?.at
    ? await db.query<any>(`SELECT ticker FROM trades WHERE mode=$1 AND status NOT IN ('cancelled','rejected') AND created_at <= $2 AND (exit_at IS NULL OR exit_at >= $2)`, [mode, new Date(last.at)])
    : [];
  const openSyms = new Set<string>(open.map((r: any) => String(r.ticker)));
  const stray = [...heldSyms].filter(s => !openSyms.has(s));
  const late = Number(closedLate[0]?.n ?? 0) + Number(openLate[0]?.n ?? 0);
  const fmt = (v: number | null, d = 2, p = '', s = '') => (v === null ? 'no snapshot yet' : `${p}${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}${s}`);
  const checks: ProofCheck[] = [
    { key: 'paper_only', label: 'Paper trading only', rule: 'No real money, ever', ok: FIXED_RULES.PAPER_ONLY, now: 'Broker endpoint fixed to the paper API in code', ever: 'No setting can change it' },
    { key: 'position_cap', label: 'No stock above 10% of equity', rule: `At most ${cap}% in one stock`, ok: worstExp === null || worstExp <= cap, now: fmt(nowExp, 2, '', '% largest'), ever: fmt(worstExp, 2, '', '% largest in any snapshot') },
    { key: 'cash', label: 'Cash never negative', rule: 'No margin, no borrowing', ok: worstCash === null || worstCash >= 0, now: fmt(nowCash, 0, '$'), ever: fmt(worstCash, 0, '$', ' lowest in any snapshot') },
    { key: 'news_link', label: 'Every trade has a news event', rule: 'No trade without a linked, cited story', ok: Number(unlinked[0]?.n ?? 0) === 0, now: `${unlinked[0]?.n ?? 0} trades missing a link`, ever: 'Checked across all trades' },
    { key: 'broker_trace', label: 'Every open position traces to a broker order', rule: 'Each trade has a broker order id', ok: Number(untracked[0]?.n ?? 0) === 0 && stray.length === 0, now: `${untracked[0]?.n ?? 0} untraced trades, ${stray.length} positions at the broker with no trade`, ever: 'Checked against the latest broker snapshot' },
    { key: 'exit_deadline', label: `Sold within ${FIXED_RULES.MAX_HOLD_TRADING_DAYS} trading days`, rule: 'Mandatory exit deadline set at entry', ok: late === 0, now: `${openLate[0]?.n ?? 0} open past deadline`, ever: `${closedLate[0]?.n ?? 0} of ${held[0]?.n ?? 0} closed trades exited late` },
  ];
  return { asOf: last?.at ? new Date(last.at) : null, snapshots: n, checks, passing: checks.filter(c => c.ok).length };
}
