import type { Db } from './db';
import type { Mode } from './types';

/**
 * The real allocation percentages for the 14 client families were NOT supplied. The table below is a clearly
 * labelled PLACEHOLDER (equal 1/14 shares, is_placeholder = TRUE). Load the real percentages with
 * `npm run families:load -- path/to/allocations.csv` (family_id,name,allocation_pct) — it validates the total = 100%.
 */
export const FAMILY_COUNT = 14;

export async function ensureFamilies(db: Db) {
  const n = await db.one<{ n: number }>('SELECT count(*)::int AS n FROM families');
  if (n && n.n > 0) return;
  const share = 100 / FAMILY_COUNT;
  for (let i = 1; i <= FAMILY_COUNT; i++) {
    await db.query(`INSERT INTO families(id, name, allocation_pct, is_placeholder) VALUES ($1,$2,$3,TRUE)`, [`fam-${String(i).padStart(2, '0')}`, `Family ${String(i).padStart(2, '0')} (placeholder)`, share]);
  }
}

export interface AllocationCheck { ok: boolean; total: number; placeholder: boolean; message: string }
export async function validateAllocations(db: Db): Promise<AllocationCheck> {
  const rows = await db.query<{ allocation_pct: number; is_placeholder: boolean }>('SELECT allocation_pct, is_placeholder FROM families');
  const total = rows.reduce((s, r) => s + Number(r.allocation_pct), 0);
  const placeholder = rows.some(r => r.is_placeholder);
  const ok = rows.length === FAMILY_COUNT && Math.abs(total - 100) < 1e-6;
  return { ok, total, placeholder, message: !rows.length ? 'No family allocations configured' : !ok ? `Allocations total ${total.toFixed(4)}% across ${rows.length} families (must be 100% across ${FAMILY_COUNT})` : placeholder ? 'Valid total, but values are PLACEHOLDER equal shares, load the real percentages before production family reporting' : 'Allocations valid (100%)' };
}

export interface FamilyView {
  family: { id: string; name: string; allocation_pct: number; is_placeholder: boolean };
  initial_capital: number; current_value: number | null; realised_pnl: number; unrealised_pnl: number | null; total_return_pct: number | null;
  exposures: { symbol: string; value: number; pct_of_family: number }[];
  recent: { trade_id: string; ticker: string; status: string; at: Date; pnl: number | null; headline: string }[];
  growth: { at: Date; value: number }[];
}

/** A family's view is its allocation_pct share of every portfolio figure. Sum over families == portfolio (reconciled in tests). */
export async function familyView(db: Db, mode: Mode, familyId: string, startingCapital: number): Promise<FamilyView | null> {
  const f = await db.one<any>('SELECT * FROM families WHERE id=$1', [familyId]);
  if (!f) return null;
  const share = Number(f.allocation_pct) / 100;
  const snap = await db.one<any>('SELECT * FROM portfolio_snapshots WHERE mode=$1 ORDER BY at DESC LIMIT 1', [mode]);
  const closed = await db.one<any>(`SELECT COALESCE(SUM(realised_pnl),0) AS v FROM trades WHERE mode=$1 AND status='closed'`, [mode]);
  const curve = await db.query<any>('SELECT at, equity FROM portfolio_snapshots WHERE mode=$1 ORDER BY at ASC', [mode]);
  const recent = await db.query<any>(`SELECT id, ticker, status, COALESCE(exit_at, entry_at, created_at) AS at, realised_pnl, headline FROM trades WHERE mode=$1 AND status NOT IN ('rejected','cancelled') ORDER BY COALESCE(exit_at, entry_at, created_at) DESC LIMIT 8`, [mode]);
  const pos = ((snap?.positions ?? []) as any[]);
  const equity = snap ? Number(snap.equity) : null;
  return {
    family: { id: f.id, name: f.name, allocation_pct: Number(f.allocation_pct), is_placeholder: !!f.is_placeholder },
    initial_capital: startingCapital * share,
    current_value: equity !== null ? equity * share : null,
    realised_pnl: Number(closed?.v ?? 0) * share,
    unrealised_pnl: snap ? Number(snap.unrealised_pnl) * share : null,
    total_return_pct: equity !== null ? ((equity - startingCapital) / startingCapital) * 100 : null,
    exposures: pos.map(p => ({ symbol: p.symbol, value: Number(p.market_value) * share, pct_of_family: equity ? (Number(p.market_value) / equity) * 100 : 0 })),
    recent: recent.map((r: any) => ({ trade_id: r.id, ticker: r.ticker, status: r.status, at: new Date(r.at), pnl: r.realised_pnl != null ? Number(r.realised_pnl) * share : null, headline: r.headline })),
    growth: curve.map((c: any) => ({ at: new Date(c.at), value: Number(c.equity) * share })),
  };
}
