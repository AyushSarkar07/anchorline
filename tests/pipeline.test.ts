import { describe, it, expect } from 'vitest';
import { makeEnv, news, OPEN, type TestEnv } from './helpers';
import { runIngest } from '@/engine/ingest';
import { runAnalysis } from '@/engine/analyze';
import { runDecisions } from '@/engine/decide';
import { runExits } from '@/engine/exits';
import { reconcileOrders } from '@/engine/reconcile';
import { takeSnapshot } from '@/engine/snapshot';
import { getActivePolicy } from '@/lib/policy';
import { tick } from '@/engine/scheduler';

const cycle = async (e: TestEnv) => {
  const p = await getActivePolicy(e.ctx.db);
  await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config);
  return runDecisions(e.ctx, p.config, p.version);
};
const seedAapl = (e: TestEnv) => { e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199); };

describe('news → trade → exit → learning', () => {
  it('opens a paper position from a genuine news event with full evidence, then closes it and updates source reliability', async () => {
    const e = await makeEnv(); seedAapl(e);
    e.src.items = [news({ externalId: 'a1' })];
    const sum = await cycle(e);
    expect(sum.orders).toBe(1);
    const t = (await e.ctx.db.query<any>('SELECT * FROM trades'))[0];
    expect(t.status).toBe('open'); expect(t.entry_qty).toBeGreaterThan(0); expect(t.news_url).toBe('https://example.com/aapl-earnings');
    expect(Number(t.allocation_pct)).toBeLessThanOrEqual(10); expect(t.policy_version).toBe(1);
    expect(t.explanation).toBeTruthy(); expect(t.deadline_at).toBeTruthy(); expect(t.risk_checks.every((c: any) => c.passed)).toBe(true);
    const ord = await e.ctx.db.query<any>('SELECT * FROM orders'); expect(ord).toHaveLength(1); expect(ord[0].status).toBe('filled');
    expect((await e.ctx.db.query('SELECT * FROM fills')).length).toBe(1);
    const before = (await e.ctx.db.one<any>(`SELECT score FROM source_stats WHERE source_id='alpaca_news'`)).score;
    // price rises, deadline arrives → system exits on its own
    e.broker.setPrice('AAPL', 206);
    e.clock.t = new Date('2026-12-18T20:30:00Z');
    const p = await getActivePolicy(e.ctx.db);
    const ex = await runExits(e.ctx, p.config); expect(ex.exits_started).toBe(1);
    const c = (await e.ctx.db.one<any>('SELECT * FROM trades'));
    expect(c.status).toBe('closed'); expect(Number(c.realised_pnl)).toBeGreaterThan(0); expect(c.thesis_correct).toBe(true);
    const after = (await e.ctx.db.one<any>(`SELECT score FROM source_stats WHERE source_id='alpaca_news'`)).score;
    expect(after).toBeGreaterThan(before);
    // the score used at entry is frozen; the post-trade score is stored separately
    expect(c.source_scores_at_entry['alpaca_news']).toBeCloseTo(before); expect(c.source_scores_after['alpaca_news'].after).toBeCloseTo(after);
    expect((await e.ctx.db.query('SELECT * FROM source_score_history')).length).toBeGreaterThan(0);
  });

  it('a losing trade lowers the source score (learning is bidirectional and measurable)', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news({ externalId: 'a1' })]; await cycle(e);
    const before = (await e.ctx.db.one<any>(`SELECT score FROM source_stats WHERE source_id='alpaca_news'`)).score;
    e.broker.setPrice('AAPL', 190); e.clock.t = new Date('2026-12-18T20:30:00Z');
    await runExits(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    expect((await e.ctx.db.one<any>('SELECT thesis_correct FROM trades')).thesis_correct).toBe(false);
    expect((await e.ctx.db.one<any>(`SELECT score FROM source_stats WHERE source_id='alpaca_news'`)).score).toBeLessThan(before);
  });

  it('is idempotent: repeating the scheduler cycle never duplicates events or orders', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news({ externalId: 'a1' })];
    await cycle(e); await cycle(e); await cycle(e);
    expect((await e.ctx.db.query('SELECT * FROM news_events')).length).toBe(1);
    expect((await e.ctx.db.query('SELECT * FROM orders')).length).toBe(1);
    expect(e.broker.submitCalls).toBe(1);
  });

  it('scheduler slots prevent a duplicate tick from running a job twice', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news({ externalId: 'a1' })];
    await tick(e.ctx); const first = await e.ctx.db.query('SELECT * FROM job_runs'); await tick(e.ctx);
    expect((await e.ctx.db.query('SELECT * FROM job_runs')).length).toBe(first.length);
  });

  it('a restart cannot place the same order twice: a pending order is found by client_order_id', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news({ externalId: 'a1' })]; await cycle(e);
    const o = await e.ctx.db.one<any>('SELECT * FROM orders');
    await e.ctx.db.query(`UPDATE orders SET status='pending_submit', broker_order_id=NULL, filled_qty=0 WHERE id=$1`, [o.id]); // simulate crash after broker accepted
    const { submitPending } = await import('@/engine/execute'); await submitPending(e.ctx, o.id);
    expect(e.broker.submitCalls).toBe(1); // reused the broker's order instead of re-submitting
  });
});

describe('evidence, dedupe, timing', () => {
  it('stores publication time and discovery time separately and keeps the original URL', async () => {
    const e = await makeEnv(); e.src.items = [news({ externalId: 'a1', minutesAgo: 30 })];
    await runIngest(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    const ev = await e.ctx.db.one<any>('SELECT * FROM news_events');
    expect(new Date(ev.published_at).getTime()).toBe(OPEN.getTime() - 30 * 60_000); expect(new Date(ev.discovered_at).getTime()).toBe(OPEN.getTime());
    expect(ev.url).toMatch(/^https:/);
  });
  it('merges duplicate news; a second source is corroboration, not a second opportunity', async () => {
    const e = await makeEnv(); seedAapl(e);
    e.src.items = [news({ externalId: 'a1' })];
    e.wire.items = [news({ externalId: 'w1', publisher: 'PR Newswire', headline: 'Apple Inc. beats earnings estimates, raises full-year guidance on record revenue', url: 'https://example.com/other' })];
    await cycle(e);
    const evs = await e.ctx.db.query<any>('SELECT status, dup_of FROM news_events'); expect(evs.filter(x => x.status === 'duplicate')).toHaveLength(1);
    expect((await e.ctx.db.query('SELECT * FROM opportunities')).length).toBe(1);
    const opp = await e.ctx.db.one<any>('SELECT contributions FROM opportunities'); expect(Object.keys(opp.contributions).sort()).toEqual(['alpaca_news', 'prnewswire']);
  });
  it('items without a usable URL or tied to no listed ticker are not evidence', async () => {
    const e = await makeEnv(); e.src.items = [news({ externalId: 'x', url: '' }), news({ externalId: 'y', tickers: ['ZZZZ'] })];
    await runIngest(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    expect((await e.ctx.db.query('SELECT * FROM news_events')).length).toBe(0);
  });
  it('contradictory / non-material news is watched or rejected and RECORDED, with no order', async () => {
    const e = await makeEnv(); seedAapl(e);
    e.src.items = [news({ externalId: 'c1', headline: 'Apple announces new accessory colours, however analysts remain mixed' }), news({ externalId: 'c2', headline: 'Apple faces lawsuit over app store probe', url: 'https://example.com/c2' })];
    const s = await cycle(e); expect(s.orders).toBe(0);
    const o = await e.ctx.db.query<any>('SELECT decision, reasons FROM opportunities'); expect(o.length).toBeGreaterThan(0); expect(o.every((x: any) => x.decision !== 'TRADE')).toBe(true);
    expect((await e.ctx.db.query('SELECT * FROM trades')).length).toBe(0);
  });
  it('a failing source does not block the others', async () => {
    const e = await makeEnv(); e.src.failing = true; e.wire.items = [news({ externalId: 'w1', publisher: 'PR Newswire' })];
    const r = await runIngest(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    expect(r.per_source.alpaca_news.error).toMatch(/unavailable/); expect(r.inserted).toBe(1);
    expect((await e.ctx.db.query(`SELECT * FROM system_errors WHERE component LIKE 'news:%'`)).length).toBe(1);
  });
});

describe('fail-closed behaviour', () => {
  it('no LLM configured → nothing analysed, nothing traded', async () => {
    const e = await makeEnv({ withLlm: false }); seedAapl(e); e.src.items = [news()]; const s = await cycle(e);
    expect(s.orders).toBe(0); expect((await e.ctx.db.query('SELECT * FROM trades')).length).toBe(0);
  });
  it('no broker configured → opportunity is blocked, never an order', async () => {
    const e = await makeEnv({ withBroker: false }); e.src.items = [news()]; const s = await cycle(e);
    expect(s.orders).toBe(0); expect((await e.ctx.db.one<any>('SELECT status FROM opportunities')).status).toBe('broker_not_configured');
  });
  it('broker down / stale price / unverified account / market closed → no trade', async () => {
    for (const mutate of [(e: TestEnv) => { e.broker.down = true; }, (e: TestEnv) => { e.broker.quoteAgeSeconds = 3600; }, (e: TestEnv) => { e.broker.verifiedPaper = false; }, (e: TestEnv) => { e.clock.t = new Date('2026-12-16T23:00:00Z'); }]) {
      const e = await makeEnv(); seedAapl(e); e.src.items = [news()]; const p = await getActivePolicy(e.ctx.db);
      await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); mutate(e);
      const s = await runDecisions(e.ctx, p.config, p.version); expect(s.orders).toBe(0);
      expect((await e.ctx.db.query('SELECT * FROM orders')).length).toBe(0);
    }
  });
  it('a broker-rejected order is recorded and the trade is marked rejected (no phantom position)', async () => {
    const e = await makeEnv(); seedAapl(e); e.broker.fillMode = 'reject'; e.src.items = [news()]; await cycle(e);
    expect((await e.ctx.db.one<any>('SELECT status FROM trades')).status).toBe('rejected'); expect((await e.ctx.db.one<any>('SELECT status FROM orders')).status).toBe('rejected');
  });
  it('partial fills are reconciled to the real filled quantity', async () => {
    const e = await makeEnv(); seedAapl(e); e.broker.fillMode = 'partial'; e.src.items = [news()]; await cycle(e);
    let t = await e.ctx.db.one<any>('SELECT * FROM trades'); const o = await e.ctx.db.one<any>('SELECT * FROM orders');
    expect(t.status).toBe('partially_filled'); expect(Number(t.entry_qty)).toBe(Number(o.filled_qty)); expect(Number(t.entry_qty)).toBeLessThan(Number(t.target_qty));
    e.broker.fillRemaining(o.broker_order_id); await reconcileOrders(e.ctx);
    t = await e.ctx.db.one<any>('SELECT * FROM trades'); expect(t.status).toBe('open'); expect(Number(t.entry_qty)).toBe(Number(t.target_qty));
    expect((await e.ctx.db.query('SELECT qty FROM fills')).reduce((s: number, r: any) => s + Number(r.qty), 0)).toBe(Number(t.target_qty));
  });
  it('an overdue position is closed at the first open session and raises an alert if exit cannot complete', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news()]; await cycle(e);
    e.broker.fillMode = 'reject'; e.clock.t = new Date('2026-12-18T20:40:00Z'); // inside the exit window; broker rejects sells
    const s = await runExits(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    expect(s.exceptions).toBeGreaterThan(0);
    expect((await e.ctx.db.one<any>('SELECT status FROM trades')).status).toBe('closing');
    expect((await e.ctx.db.query(`SELECT * FROM emails_out WHERE kind LIKE 'alert-exit-%'`)).length).toBe(1);
    expect((await e.ctx.db.query(`SELECT * FROM audit_events WHERE action='exit.exception'`)).length).toBeGreaterThan(0);
    e.broker.fillMode = 'immediate'; e.clock.t = new Date('2026-12-18T20:50:00Z');
    await runExits(e.ctx, (await getActivePolicy(e.ctx.db)).config);
    expect((await e.ctx.db.one<any>('SELECT status FROM trades')).status).toBe('closed');
  });
  it('never exceeds the 10% cap or negative cash across many concurrent opportunities', async () => {
    const e = await makeEnv(); const tick_ = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'JPM', 'WMT', 'KO', 'HD', 'DIS', 'NKE', 'V', 'MA'];
    e.src.items = tick_.map((t, i) => news({ externalId: 'm' + i, tickers: [t], headline: `${t === 'AAPL' ? 'Apple Inc.' : t} wins major contract and raises guidance record ${i}`, url: 'https://example.com/' + i })); // some tickers have no price → blocked
    tick_.forEach(t => { e.broker.setPrice(t, 300); e.broker.referencePrices.set(t, 299); });
    await cycle(e);
    const acct = await e.broker.getAccount(); expect(acct.cash).toBeGreaterThanOrEqual(0);
    for (const p of await e.broker.getPositions()) expect(p.market_value / acct.equity).toBeLessThanOrEqual(0.1);
    expect((await e.ctx.db.query(`SELECT * FROM trades WHERE status IN ('open','partially_filled')`)).length).toBeLessThanOrEqual(12);
  });
});

describe('portfolio snapshots reconcile', () => {
  it('equity = cash + invested; total P&L reconciles to realised + unrealised', async () => {
    const e = await makeEnv(); seedAapl(e); e.src.items = [news()]; await cycle(e); e.broker.setPrice('AAPL', 202); await takeSnapshot(e.ctx);
    const { portfolioSummary } = await import('@/lib/metrics'); const pf = await portfolioSummary(e.ctx.db, 'live');
    expect(pf.reconciliation_delta!).toBeCloseTo(0, 4); expect(pf.pnl_reconciliation_delta!).toBeCloseTo(0, 4); expect(pf.unrealised_pnl!).toBeGreaterThan(0); expect(pf.completed_trades).toBe(0);
  });
});
