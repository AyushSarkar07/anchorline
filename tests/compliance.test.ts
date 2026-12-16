import { describe, it, expect } from 'vitest';
import { makeEnv } from './helpers';
import { complianceProof } from '@/lib/compliance';

const snap = (db: any, at: string, cash: number, exp: number, positions: any[] = []) =>
  db.query(`INSERT INTO portfolio_snapshots(mode, at, equity, cash, invested, realised_pnl, unrealised_pnl, max_exposure_pct, positions) VALUES ('live',$1,100000,$2,0,0,0,$3,$4)`, [at, cash, exp, JSON.stringify(positions)]);

describe('compliance proof', () => {
  it('with no records every rule holds and says there is no snapshot yet', async () => {
    const e = await makeEnv(); const p = await complianceProof(e.ctx.db, 'live');
    expect(p.checks).toHaveLength(6); expect(p.passing).toBe(6); expect(p.snapshots).toBe(0); expect(p.checks.find(c => c.key === 'position_cap')!.now).toMatch(/no snapshot/);
  });
  it('clean snapshots pass and report the worst value ever seen', async () => {
    const e = await makeEnv(); await snap(e.ctx.db, '2026-12-16T15:00:00Z', 60000, 8.2); await snap(e.ctx.db, '2026-12-16T16:00:00Z', 55000, 9.6);
    const p = await complianceProof(e.ctx.db, 'live'); const cap = p.checks.find(c => c.key === 'position_cap')!; const cash = p.checks.find(c => c.key === 'cash')!;
    expect(cap.ok).toBe(true); expect(cap.ever).toContain('9.60'); expect(cash.ok).toBe(true); expect(cash.ever).toContain('55,000'.replace(',', '')); expect(p.snapshots).toBe(2);
  });
  it('a past breach stays visible even after the portfolio is back inside the rules', async () => {
    const e = await makeEnv(); await snap(e.ctx.db, '2026-12-16T15:00:00Z', 60000, 10.4); await snap(e.ctx.db, '2026-12-16T16:00:00Z', 60000, 6);
    const cap = (await complianceProof(e.ctx.db, 'live')).checks.find(c => c.key === 'position_cap')!;
    expect(cap.ok).toBe(false); expect(cap.now).toContain('6.00'); expect(cap.ever).toContain('10.40');
  });
  it('negative cash in any snapshot is a breach', async () => {
    const e = await makeEnv(); await snap(e.ctx.db, '2026-12-16T15:00:00Z', -5, 5);
    const p = await complianceProof(e.ctx.db, 'live'); expect(p.checks.find(c => c.key === 'cash')!.ok).toBe(false); expect(p.passing).toBe(5);
  });
  it('a broker position with no ledger trade is a breach', async () => {
    const e = await makeEnv(); await snap(e.ctx.db, '2026-12-16T15:00:00Z', 60000, 5, [{ symbol: 'ZZZZ', market_value: 5000 }]);
    const t = (await complianceProof(e.ctx.db, 'live')).checks.find(c => c.key === 'broker_trace')!; expect(t.ok).toBe(false); expect(t.now).toContain('1 positions');
  });
  it('demo and live records never mix', async () => {
    const e = await makeEnv(); await e.ctx.db.query(`INSERT INTO portfolio_snapshots(mode, at, equity, cash, invested, realised_pnl, unrealised_pnl, max_exposure_pct, positions) VALUES ('demo','2026-12-16T15:00:00Z',100000,-1,0,0,0,50,'[]')`);
    expect((await complianceProof(e.ctx.db, 'live')).passing).toBe(6);
  });
  it('a position sold just AFTER the snapshot is not a stray position (stop-loss race)', async () => {
    const e = await makeEnv(); const db = e.ctx.db;
    await db.query(`SET session_replication_role = replica`);
    await db.query(`INSERT INTO trades(id, mode, opportunity_id, event_id, ticker, status, target_qty, policy_version, news_url, created_at, entry_at, exit_at, exit_reason, deadline_at) VALUES ('T-race','live','o','e','NVDA','closed',10,1,'https://x.test','2026-12-16T14:33:00Z','2026-12-16T14:33:30Z','2026-12-16T16:02:17Z','stop_loss','2026-12-18T21:00:00Z')`);
    await db.query(`INSERT INTO orders(id, mode, trade_id, purpose, client_order_id, broker_order_id, symbol, side, qty, status) VALUES ('ord1','live','T-race','entry','T-race-entry','b1','NVDA','buy',10,'filled')`);
    await snap(db, '2026-12-16T16:00:41Z', 60000, 5, [{ symbol: 'NVDA', market_value: 5000 }]);
    const t = (await complianceProof(db, 'live', new Date('2026-12-16T16:07:00Z'))).checks.find(c => c.key === 'broker_trace')!; expect(t.ok).toBe(true);
    await db.query(`SET session_replication_role = DEFAULT`);
  });
  it('but a snapshot position whose trade was already sold BEFORE the snapshot is a stray position', async () => {
    const e = await makeEnv(); const db = e.ctx.db;
    await db.query(`SET session_replication_role = replica`);
    await db.query(`INSERT INTO trades(id, mode, opportunity_id, event_id, ticker, status, target_qty, policy_version, news_url, created_at, entry_at, exit_at, exit_reason, deadline_at) VALUES ('T-old','live','o','e','NVDA','closed',10,1,'https://x.test','2026-12-16T14:33:00Z','2026-12-16T14:33:30Z','2026-12-16T15:00:00Z','take_profit','2026-12-18T21:00:00Z')`);
    await snap(db, '2026-12-16T16:00:41Z', 60000, 5, [{ symbol: 'NVDA', market_value: 5000 }]);
    const t = (await complianceProof(db, 'live', new Date('2026-12-16T16:07:00Z'))).checks.find(c => c.key === 'broker_trace')!; expect(t.ok).toBe(false);
    await db.query(`SET session_replication_role = DEFAULT`);
  });
});
