import { FIXED_RULES, type Policy } from './policy';
import type { TradingCalendar } from './calendar';

/**
 * Independent, deterministic risk engine. Pure functions: no I/O, no LLM. The LLM can only *suggest*;
 * every order must come through `checkEntry`. Any unknown input FAILS CLOSED.
 */
export interface Holding { symbol: string; qty: number; market_value: number }
export interface RiskContext {
  now: Date;
  policy: Policy;
  calendar: TradingCalendar;
  account: { verified_paper: boolean; equity: number | null; cash: number | null; trading_blocked?: boolean } | null;
  holdings: Holding[] | null;
  /** cash already earmarked by working (unfilled) entry orders */
  pending_buy_notional: number;
  pending_buy_symbols: string[];
  opened_today: number;
  price: { value: number | null; as_of: Date | null; tradable: boolean | null };
  max_price_age_seconds: number;
  evidence: { event_id?: string | null; url?: string | null; published_at?: Date | null; headline?: string | null; reachable?: boolean | null };
  source_trust: number | null;
}
export interface Check { name: string; passed: boolean; detail: string }
export interface RiskResult { approved: boolean; qty: number; est_price: number | null; est_notional: number; projected_exposure_pct: number; checks: Check[]; failed: string[] }

const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : Infinity);
const fmt = (n: number) => n.toFixed(2);

export function checkEntry(ctx: RiskContext, symbol: string): RiskResult {
  const checks: Check[] = [];
  const add = (name: string, passed: boolean, detail: string) => checks.push({ name, passed, detail });
  const { policy: p, account: a, price } = ctx;
  const sym = symbol.toUpperCase();

  add('paper_account_verified', !!a?.verified_paper, a?.verified_paper ? 'Alpaca paper endpoint and PA account verified' : 'Account/endpoint could not be verified as paper, so the check fails closed');
  add('account_not_blocked', !!a && !a.trading_blocked, a ? (a.trading_blocked ? 'Broker reports trading_blocked' : 'Account trading allowed') : 'Account unknown');
  const equityKnown = a?.equity != null && a.equity > 0 && a?.cash != null;
  add('account_state_known', equityKnown, equityKnown ? `equity $${fmt(a!.equity!)}, cash $${fmt(a!.cash!)}` : 'Equity/cash unavailable, so the check fails closed');
  add('holdings_known', ctx.holdings !== null, ctx.holdings ? `${ctx.holdings.length} open holdings read from broker` : 'Positions unavailable, so the check fails closed');
  add('trading_enabled', p.trading_enabled, p.trading_enabled ? 'Policy allows trading' : 'Trading disabled by policy');

  const st = ctx.calendar.state(ctx.now);
  add('market_open', st.state === 'open', `Session state: ${st.state}`);
  const inPilot = st.date >= FIXED_RULES.PILOT_START && st.date <= FIXED_RULES.PILOT_END;
  add('within_pilot_window', inPilot, `Session ${st.date}; pilot ${FIXED_RULES.PILOT_START} → ${FIXED_RULES.PILOT_END}`);
  const minsToClose = ctx.calendar.minutesToClose(ctx.now);
  add('time_before_close', minsToClose !== null && minsToClose >= p.min_minutes_before_close_for_entry,
    minsToClose === null ? 'Market not open' : `${Math.floor(minsToClose)} min to close (min ${p.min_minutes_before_close_for_entry})`);
  const tradeDay = st.date;
  const deadlineOk = ctx.calendar.isTradingDay(tradeDay);
  add('exit_deadline_computable', deadlineOk, deadlineOk ? `Exit deadline ${ctx.calendar.exitDeadline(tradeDay, p.hold_trading_days).toISOString()}` : 'No valid trading day');

  const evOk = !!(ctx.evidence.event_id && ctx.evidence.url && /^https?:\/\//.test(ctx.evidence.url) && ctx.evidence.published_at && ctx.evidence.headline);
  add('news_evidence_present', evOk, evOk ? 'Event id, URL, headline and publication time recorded' : 'No traceable news evidence. A trade without a source is forbidden');
  add('news_link_reachable', ctx.evidence.reachable === true, ctx.evidence.reachable === true ? 'The cited news page opens' : ctx.evidence.reachable === false ? 'The cited news page is not reachable, so it cannot back a trade' : 'Link check unavailable, failing closed');
  add('source_trust_minimum', ctx.source_trust !== null && ctx.source_trust >= p.min_source_trust,
    ctx.source_trust === null ? 'Source trust unknown' : `trust ${ctx.source_trust.toFixed(2)} ≥ ${p.min_source_trust}`);

  const allowed = p.watchlist.length === 0 || p.watchlist.includes(sym);
  add('ticker_allowed', allowed && !p.blocked_tickers.includes(sym), allowed ? (p.blocked_tickers.includes(sym) ? 'Ticker blocked by policy' : 'Ticker permitted') : 'Ticker outside policy watchlist');
  add('tradable_asset', price.tradable === true, price.tradable === true ? 'Asset active & tradable' : 'Asset tradability unconfirmed');

  const ageSec = price.as_of ? (ctx.now.getTime() - price.as_of.getTime()) / 1000 : Infinity;
  const priceOk = price.value !== null && price.value > 0 && ageSec <= ctx.max_price_age_seconds;
  add('price_fresh', priceOk, price.value === null ? 'No market price' : `$${fmt(price.value)} aged ${Number.isFinite(ageSec) ? Math.round(ageSec) : '∞'}s (max ${ctx.max_price_age_seconds}s)`);

  const held = (ctx.holdings ?? []).find(h => h.symbol === sym);
  add('no_existing_position', !held && !ctx.pending_buy_symbols.includes(sym), held ? `Already hold ${held.qty} ${sym}` : ctx.pending_buy_symbols.includes(sym) ? 'Entry order already pending' : 'No existing/pending position');
  add('open_positions_limit', (ctx.holdings?.length ?? Infinity) + ctx.pending_buy_symbols.length < p.max_open_positions, `${ctx.holdings?.length ?? '?'} open + ${ctx.pending_buy_symbols.length} pending of max ${p.max_open_positions}`);
  add('daily_trade_limit', ctx.opened_today < p.max_new_trades_per_day, `${ctx.opened_today} opened today of max ${p.max_new_trades_per_day}`);

  // ----- sizing (only meaningful when state is known) -----
  let qty = 0; let notional = 0; let projected = 0;
  const px = price.value ?? 0;
  if (equityKnown && priceOk && ctx.holdings) {
    const equity = a!.equity!;
    const buffer = 1.005; // assume fill up to 0.5% above last price
    const existing = held?.market_value ?? 0; // current market value, not cost
    const targetNotional = (p.target_allocation_pct / 100) * equity;
    const capRoom = (FIXED_RULES.MAX_STOCK_PCT / 100) * equity - existing;
    const reserve = (p.cash_reserve_pct / 100) * equity;
    const cashRoom = a!.cash! - ctx.pending_buy_notional - reserve;
    const budget = Math.max(0, Math.min(targetNotional, capRoom, cashRoom));
    qty = Math.floor(budget / (px * buffer));
    notional = qty * px * buffer;
    projected = pct(existing + qty * px * buffer, equity);
  }
  add('quantity_positive', qty >= 1, qty >= 1 ? `Sized ${qty} shares (~$${fmt(notional)})` : 'No permissible size under cash / exposure limits');
  add('stock_exposure_cap', qty >= 1 && projected <= FIXED_RULES.MAX_STOCK_PCT, `projected exposure ${Number.isFinite(projected) ? projected.toFixed(2) : '?'}% ≤ ${FIXED_RULES.MAX_STOCK_PCT}% hard cap`);
  const cashAfter = equityKnown ? a!.cash! - ctx.pending_buy_notional - notional : NaN;
  add('cash_non_negative', equityKnown && cashAfter >= FIXED_RULES.MIN_CASH, `cash after order $${Number.isFinite(cashAfter) ? fmt(cashAfter) : '?'} ≥ $0 (no margin)`);

  const failed = checks.filter(c => !c.passed).map(c => c.name);
  return { approved: failed.length === 0, qty: failed.length ? 0 : qty, est_price: price.value, est_notional: notional, projected_exposure_pct: Number.isFinite(projected) ? projected : 0, checks, failed };
}

/** Portfolio-level exposure table from actual market values. */
export function exposures(equity: number, holdings: Holding[]) {
  return holdings.map(h => ({ symbol: h.symbol, market_value: h.market_value, pct: equity > 0 ? (h.market_value / equity) * 100 : 0 }))
    .sort((a, b) => b.pct - a.pct);
}

/** Position exit evaluation: mandatory deadline always wins. */
export type ExitReason = 'deadline' | 'pilot_end' | 'take_profit' | 'stop_loss' | 'exposure_cap' | 'manual_close';
/** A winner that drifts above this share of equity is sold in full, so the 10% hard cap also holds after entry. */
export const EXPOSURE_EXIT_PCT = 9.5;
export function exitDue(args: {
  now: Date; policy: Policy; calendar: TradingCalendar; deadline_at: Date; entry_price: number; last_price: number | null; exposure_pct?: number | null;
}): { due: boolean; reason?: ExitReason; urgent: boolean; detail: string } {
  const { now, policy, calendar, deadline_at, entry_price, last_price, exposure_pct } = args;
  const st = calendar.state(now);
  const winStart = new Date(deadline_at.getTime() - policy.exit_start_minutes_before_close * 60_000);
  // Past the deadline (e.g. worker was down): exit at the first opportunity, flagged urgent.
  if (now >= deadline_at) return { due: st.state === 'open', reason: 'deadline', urgent: true, detail: 'Deadline passed: exit as soon as the market is open' };
  if (now >= winStart && st.state === 'open') return { due: true, reason: 'deadline', urgent: false, detail: 'Inside mandatory-exit window' };
  if (st.state === 'open' && policy.close_all_positions) return { due: true, reason: 'manual_close', urgent: false, detail: 'Close-all instruction is active' };
  if (st.state === 'open' && exposure_pct != null && exposure_pct > EXPOSURE_EXIT_PCT) return { due: true, reason: 'exposure_cap', urgent: false, detail: `Position is ${exposure_pct.toFixed(2)}% of equity, above the ${EXPOSURE_EXIT_PCT}% guard (hard cap ${FIXED_RULES.MAX_STOCK_PCT}%)` };
  if (policy.flatten_by_pilot_end && st.state === 'open' && st.date >= FIXED_RULES.PILOT_END && st.session) {
    const flatStart = new Date(st.session.close.getTime() - policy.exit_start_minutes_before_close * 60_000);
    if (now >= flatStart) return { due: true, reason: 'pilot_end', urgent: false, detail: 'Pilot final session: closing all positions' };
  }
  if (st.state === 'open' && last_price && entry_price > 0) {
    const ret = (last_price / entry_price - 1) * 100;
    if (ret >= policy.take_profit_pct) return { due: true, reason: 'take_profit', urgent: false, detail: `Return ${ret.toFixed(2)}% ≥ take-profit ${policy.take_profit_pct}%` };
    if (ret <= -policy.stop_loss_pct) return { due: true, reason: 'stop_loss', urgent: false, detail: `Return ${ret.toFixed(2)}% ≤ -${policy.stop_loss_pct}% stop` };
  }
  return { due: false, urgent: false, detail: 'Within holding window' };
}
