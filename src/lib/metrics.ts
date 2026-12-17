import type { Db } from './db';
import type { Mode } from './types';
import { FIXED_RULES } from './policy';
import { defaultCalendar, etDate, fmtIST, type TradingCalendar } from './calendar';

/**
 * Single source of truth for every number shown on the dashboards AND in the e-mail reports.
 * Definitions are documented in docs/METRICS.md. Every percentage names its numerator/denominator.
 */
export interface PortfolioSummary {
  as_of: Date | null; has_data: boolean;
  starting_capital: number; equity: number | null; cash: number | null; invested: number | null;
  realised_pnl: number; unrealised_pnl: number | null; total_pnl: number | null; total_return_pct: number | null;
  max_exposure_pct: number | null; open_positions: number; completed_trades: number; target_trades: number;
  /** equity − (cash + invested): must be ≈ 0 when reconciled with the broker */
  reconciliation_delta: number | null;
  /** equity − starting − realised − unrealised: ≈ 0 absent fees/dividends */
  pnl_reconciliation_delta: number | null;
}

export async function portfolioSummary(db: Db, mode: Mode): Promise<PortfolioSummary> {
  const snap = await db.one<any>(`SELECT * FROM portfolio_snapshots WHERE mode=$1 ORDER BY at DESC LIMIT 1`, [mode]);
  const closed = await db.one<any>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(realised_pnl),0) AS pnl FROM trades WHERE mode=$1 AND status='closed' AND entry_price IS NOT NULL AND exit_price IS NOT NULL`, [mode]);
  const open = await db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode=$1 AND status IN ('open','partially_filled','closing')`, [mode]);
  const start = FIXED_RULES.STARTING_CAPITAL;
  if (!snap) {
    return { as_of: null, has_data: false, starting_capital: start, equity: null, cash: null, invested: null, realised_pnl: Number(closed?.pnl ?? 0), unrealised_pnl: null, total_pnl: null, total_return_pct: null, max_exposure_pct: null, open_positions: open?.n ?? 0, completed_trades: closed?.n ?? 0, target_trades: FIXED_RULES.TARGET_COMPLETED_TRADES, reconciliation_delta: null, pnl_reconciliation_delta: null };
  }
  const equity = Number(snap.equity); const unreal = Number(snap.unrealised_pnl); const real = Number(closed?.pnl ?? 0);
  return {
    as_of: new Date(snap.at), has_data: true, starting_capital: start, equity, cash: Number(snap.cash), invested: Number(snap.invested),
    realised_pnl: real, unrealised_pnl: unreal, total_pnl: equity - start, total_return_pct: ((equity - start) / start) * 100,
    max_exposure_pct: Number(snap.max_exposure_pct), open_positions: open?.n ?? 0, completed_trades: closed?.n ?? 0, target_trades: FIXED_RULES.TARGET_COMPLETED_TRADES,
    reconciliation_delta: equity - (Number(snap.cash) + Number(snap.invested)),
    pnl_reconciliation_delta: equity - start - real - unreal,
  };
}

export async function equityCurve(db: Db, mode: Mode) {
  return db.query<{ at: Date; equity: number }>(`SELECT at, equity FROM portfolio_snapshots WHERE mode=$1 ORDER BY at ASC`, [mode]);
}

export async function tradeList(db: Db, mode: Mode, where = '', params: any[] = []) {
  return db.query<any>(`SELECT t.*, o.score, o.decision FROM trades t JOIN opportunities o ON o.id=t.opportunity_id WHERE t.mode=$1 ${where} ORDER BY t.created_at DESC`, [mode, ...params]);
}

/** Per-trade unrealised P&L = (current price − entry) × qty, using the latest broker snapshot of each position. */
export async function openPositionsLive(db: Db, mode: Mode) {
  const snap = await db.one<any>(`SELECT positions, equity, at FROM portfolio_snapshots WHERE mode=$1 ORDER BY at DESC LIMIT 1`, [mode]);
  const trades = await tradeList(db, mode, `AND t.status IN ('open','partially_filled','closing')`);
  const posBy: Record<string, any> = Object.fromEntries(((snap?.positions ?? []) as any[]).map(p => [p.symbol, p]));
  const equity = snap ? Number(snap.equity) : null;
  return trades.map(t => {
    const p = posBy[t.ticker];
    const price = p ? Number(p.current_price) : null;
    const qty = Number(t.entry_qty) - Number(t.exit_qty ?? 0);
    const mv = p ? Number(p.market_value) : null;
    return { ...t, current_price: price, market_value: mv, unrealised_pnl: price !== null && t.entry_price ? (price - Number(t.entry_price)) * qty : null, exposure_pct: mv !== null && equity ? (mv / equity) * 100 : null };
  });
}

export function holdingRemaining(deadline: Date | string | null, now: Date, cal: TradingCalendar = defaultCalendar) {
  if (!deadline) return { hours: null as number | null, trading_days_left: null as number | null, label: 'n/a' };
  const d = new Date(deadline); const ms = d.getTime() - now.getTime();
  const left = ms <= 0 ? 0 : ms / 3600_000;
  const days = cal.tradingDaysBetween(etDate(now), etDate(d)).length;
  return { hours: left, trading_days_left: ms <= 0 ? 0 : days, label: ms <= 0 ? 'OVERDUE' : `${days} trading day${days === 1 ? '' : 's'} left · deadline ${fmtIST(d)}` };
}

export async function sourceTable(db: Db, mode: Mode) {
  return db.query<any>(
    `SELECT s.id, s.name, s.kind, s.enabled, s.base_trust, st.considered, st.traded, st.completed, st.wins, st.losses, st.sum_return, st.score, st.confidence, st.alpha, st.beta,
            (SELECT h.score_after FROM source_score_history h WHERE h.source_id=s.id AND h.mode=$1 ORDER BY h.at DESC, h.id DESC LIMIT 1) AS last_after
       FROM sources s JOIN source_stats st ON st.source_id=s.id AND st.mode=$1 ORDER BY st.score DESC`, [mode]);
}

export interface PilotSession { date: string; state: 'future' | 'covered' | 'missed' | 'today'; first_activity: Date | null }
/** Honest disclosure of pilot sessions the system was not running for (never backfilled). */
export async function pilotSessions(db: Db, mode: Mode, now: Date, cal: TradingCalendar = defaultCalendar): Promise<PilotSession[]> {
  const first = await db.one<{ t: Date | null }>(`SELECT min(started_at) AS t FROM job_runs WHERE slot NOT LIKE 'demo%'`);
  const firstAt = mode === 'demo' ? new Date('2000-01-01T00:00:00Z') : first?.t ? new Date(first.t) : null; // demo replay covers every pilot session by construction
  return cal.tradingDaysBetween(FIXED_RULES.PILOT_START, FIXED_RULES.PILOT_END).map(date => {
    const s = cal.session(date)!;
    if (mode === 'demo') return { date, state: 'covered' as const, first_activity: firstAt };
    if (s.open > now) return { date, state: 'future' as const, first_activity: firstAt };
    if (etDate(now) === date) return { date, state: 'today' as const, first_activity: firstAt };
    return { date, state: firstAt && firstAt < s.close ? 'covered' as const : 'missed' as const, first_activity: firstAt };
  });
}

export async function costSummary(db: Db, mode: Mode, pilotDays: number) {
  const byDay = await db.query<any>(`SELECT to_char(day, 'YYYY-MM-DD') AS day, category, basis, SUM(amount) AS amount, SUM(quantity) AS qty, COUNT(*)::int AS n FROM cost_records WHERE mode=$1 GROUP BY day, category, basis ORDER BY day DESC, category`, [mode]);
  const totals = await db.query<any>(`SELECT basis, SUM(amount) AS amount, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE amount IS NULL)::int AS unknown FROM cost_records WHERE mode=$1 GROUP BY basis`, [mode]);
  const completed = await db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode=$1 AND status='closed'`, [mode]);
  const events = await db.one<any>(`SELECT COUNT(*)::int AS n FROM analyses WHERE mode=$1`, [mode]);
  const known = totals.reduce((s: number, r: any) => s + Number(r.amount ?? 0), 0);
  const unknown = totals.reduce((s: number, r: any) => s + Number(r.unknown ?? 0), 0);
  return { byDay, totals, known_total: known, unknown_rows: unknown, completed_trades: completed?.n ?? 0, analysed_events: events?.n ?? 0, pilotDays };
}
