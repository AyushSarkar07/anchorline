import type { AppContext } from '@/lib/types';
import { recordError } from '@/lib/util';

/** Persist a broker-sourced portfolio snapshot (equity, cash, positions) plus realised P&L from closed trades. */
export async function takeSnapshot(ctx: AppContext): Promise<boolean> {
  if (!ctx.broker) return false;
  try {
    const [a, pos] = await Promise.all([ctx.broker.getAccount(), ctx.broker.getPositions()]);
    const invested = pos.reduce((s, p) => s + p.market_value, 0);
    const unreal = pos.reduce((s, p) => s + p.unrealized_pl, 0);
    const real = await ctx.db.one<{ v: number }>(`SELECT COALESCE(SUM(realised_pnl),0) AS v FROM trades WHERE mode=$1 AND status='closed'`, [ctx.mode]);
    const maxExp = a.equity > 0 && pos.length ? Math.max(...pos.map(p => (p.market_value / a.equity) * 100)) : 0;
    await ctx.db.query(
      `INSERT INTO portfolio_snapshots(mode, at, equity, cash, invested, realised_pnl, unrealised_pnl, max_exposure_pct, positions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.mode, ctx.now(), a.equity, a.cash, invested, real?.v ?? 0, unreal, maxExp, JSON.stringify(pos)]);
    return true;
  } catch (e) { await recordError(ctx.db, ctx.mode, 'snapshot', e, undefined, 'warn'); return false; }
}
