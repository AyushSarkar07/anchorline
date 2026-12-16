import { describe, it, expect } from 'vitest';
import { checkEntry, exitDue, type RiskContext } from '@/lib/risk';
import { DEFAULT_POLICY } from '@/lib/policy';
import { TradingCalendar } from '@/lib/calendar';

const cal = new TradingCalendar();
const NOW = new Date('2026-12-16T15:00:00Z');
const base = (over: Partial<RiskContext> = {}): RiskContext => ({
  now: NOW, policy: { ...DEFAULT_POLICY }, calendar: cal,
  account: { verified_paper: true, equity: 100_000, cash: 100_000 }, holdings: [], pending_buy_notional: 0, pending_buy_symbols: [], opened_today: 0,
  price: { value: 200, as_of: new Date(NOW.getTime() - 10_000), tradable: true }, max_price_age_seconds: 180,
  evidence: { event_id: 'EVT-1', url: 'https://example.com/x', published_at: new Date('2026-12-16T14:45:00Z'), headline: 'h', reachable: true }, source_trust: 0.7, ...over,
});

describe('risk engine — hard rules', () => {
  it('approves a clean order sized at the target allocation, below the 10% cap', () => {
    const r = checkEntry(base(), 'AAPL');
    expect(r.approved).toBe(true);
    expect(r.qty).toBe(Math.floor(6000 / (200 * 1.005)));
    expect(r.projected_exposure_pct).toBeLessThan(10);
  });
  it('never lets one stock exceed 10% of equity, using CURRENT market value of the existing holding', () => {
    const r = checkEntry(base({ holdings: [{ symbol: 'AAPL', qty: 40, market_value: 9_500 }] }), 'AAPL');
    expect(r.approved).toBe(false); // existing position already blocks a second one
    expect(r.failed).toContain('no_existing_position');
  });
  it('caps size so projected exposure ≤ 10% even with an aggressive policy', () => {
    const r = checkEntry(base({ policy: { ...DEFAULT_POLICY, target_allocation_pct: 9 } }), 'MSFT');
    expect(r.projected_exposure_pct).toBeLessThanOrEqual(10);
  });
  it('cannot let cash go negative or use margin', () => {
    const r = checkEntry(base({ account: { verified_paper: true, equity: 100_000, cash: 1_000 } }), 'AAPL');
    expect(r.approved).toBe(false);
    expect(r.qty).toBe(0);
  });
  it('reserves cash for pending orders', () => {
    const r = checkEntry(base({ account: { verified_paper: true, equity: 100_000, cash: 8_000 }, pending_buy_notional: 6_000 }), 'AAPL');
    expect(r.approved).toBe(false);
  });
  it('fails closed on unverified / unknown account, holdings, price, market closed', () => {
    expect(checkEntry(base({ account: { verified_paper: false, equity: 1e5, cash: 1e5 } }), 'AAPL').failed).toContain('paper_account_verified');
    expect(checkEntry(base({ account: null }), 'AAPL').approved).toBe(false);
    expect(checkEntry(base({ holdings: null }), 'AAPL').approved).toBe(false);
    expect(checkEntry(base({ price: { value: null, as_of: null, tradable: true } }), 'AAPL').approved).toBe(false);
    expect(checkEntry(base({ price: { value: 200, as_of: new Date(NOW.getTime() - 900_000), tradable: true } }), 'AAPL').failed).toContain('price_fresh');
    expect(checkEntry(base({ now: new Date('2026-12-16T22:00:00Z') }), 'AAPL').failed).toContain('market_open');
  });
  it('requires traceable news evidence', () => {
    expect(checkEntry(base({ evidence: { event_id: null, url: null, published_at: null, headline: null } }), 'AAPL').failed).toContain('news_evidence_present');
    expect(checkEntry(base({ evidence: { event_id: 'e', url: 'not-a-url', published_at: NOW, headline: 'h' } }), 'AAPL').failed).toContain('news_evidence_present');
  });
  it('enforces policy watchlist / blocklist / disabled trading / source trust', () => {
    expect(checkEntry(base({ policy: { ...DEFAULT_POLICY, blocked_tickers: ['AAPL'] } }), 'AAPL').failed).toContain('ticker_allowed');
    expect(checkEntry(base({ policy: { ...DEFAULT_POLICY, watchlist: ['MSFT'] } }), 'AAPL').failed).toContain('ticker_allowed');
    expect(checkEntry(base({ policy: { ...DEFAULT_POLICY, trading_enabled: false } }), 'AAPL').failed).toContain('trading_enabled');
    expect(checkEntry(base({ source_trust: 0.1 }), 'AAPL').failed).toContain('source_trust_minimum');
  });
  it('limits open positions and daily trades', () => {
    expect(checkEntry(base({ opened_today: 10 }), 'AAPL').failed).toContain('daily_trade_limit');
    const many = Array.from({ length: 12 }, (_, i) => ({ symbol: 'S' + i, qty: 1, market_value: 100 }));
    expect(checkEntry(base({ holdings: many }), 'AAPL').failed).toContain('open_positions_limit');
  });
  it('blocks entries outside the pilot window', () => {
    expect(checkEntry(base({ now: new Date('2026-12-24T15:00:00Z') }), 'AAPL').failed).toContain('within_pilot_window'); // the day after the last pilot session
    expect(checkEntry(base({ now: new Date('2026-12-13T15:00:00Z') }), 'AAPL').failed).toContain('within_pilot_window'); // before the first
  });
  it('allows entries on the extended last sessions, 21 to 23 December', () => {
    for (const d of ['2026-12-21', '2026-12-22', '2026-12-23']) expect(checkEntry(base({ now: new Date(`${d}T15:00:00Z`) }), 'AAPL').failed, d).not.toContain('within_pilot_window');
  });
});

describe('mandatory exits', () => {
  const deadline = cal.exitDeadline('2026-12-16'); // close of Fri 18 Dec
  it('computes the 3-trading-day deadline from the real calendar', () => {
    expect(deadline.toISOString()).toBe('2026-12-18T21:00:00.000Z');
    expect(cal.exitDeadline('2026-12-23').toISOString()).toBe('2026-12-28T21:00:00.000Z'); // Dec 24 early close, Dec 25 holiday + weekend skipped
  });
  it('is due inside the exit window and always urgent after the deadline', () => {
    const p = DEFAULT_POLICY;
    expect(exitDue({ now: new Date('2026-12-17T15:00:00Z'), policy: p, calendar: cal, deadline_at: deadline, entry_price: 100, last_price: 100 }).due).toBe(false);
    expect(exitDue({ now: new Date('2026-12-18T20:30:00Z'), policy: p, calendar: cal, deadline_at: deadline, entry_price: 100, last_price: 100 }).due).toBe(true);
    const late = exitDue({ now: new Date('2026-12-21T15:00:00Z'), policy: p, calendar: cal, deadline_at: deadline, entry_price: 100, last_price: 100 });
    expect(late.due).toBe(true); expect(late.urgent).toBe(true);
  });
  it('supports take-profit / stop-loss early exits but the deadline always wins', () => {
    const p = DEFAULT_POLICY;
    expect(exitDue({ now: NOW, policy: p, calendar: cal, deadline_at: deadline, entry_price: 100, last_price: 105 }).reason).toBe('take_profit');
    expect(exitDue({ now: NOW, policy: p, calendar: cal, deadline_at: deadline, entry_price: 100, last_price: 96 }).reason).toBe('stop_loss');
  });
});
