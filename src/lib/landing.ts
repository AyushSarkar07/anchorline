import { getDb } from './db';
import { complianceProof } from './compliance';
import { defaultCalendar } from './calendar';
import { portfolioSummary } from './metrics';

export interface LandingFacts { cycleMinutes: number | null; passing: number; total: number; decisions: number; trades: number; open: number; sources: number; equity: number | null; returnPct: number | null; cashPct: number | null; completed: number; target: number; largestPct: number | null }

/** A few live numbers for the public home page. Any failure returns null and the page simply omits them. */
async function loadFacts(): Promise<LandingFacts | null> {
  try {
    const db = await getDb(); const now = new Date();
    const [proof, last, dec, tr, op, src, pf] = await Promise.all([
      complianceProof(db, 'live', now),
      db.one<any>(`SELECT MAX(finished_at) AS t FROM job_runs WHERE status='ok' AND slot NOT LIKE 'demo-%'`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM opportunities WHERE mode='live'`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode='live' AND status NOT IN ('rejected','cancelled')`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode='live' AND status IN ('open','partially_filled','closing')`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM source_stats WHERE mode='live'`),
      portfolioSummary(db, 'live'),
    ]);
    return { cycleMinutes: last?.t ? Math.max(0, Math.round((now.getTime() - new Date(last.t).getTime()) / 60000)) : null, passing: proof.passing, total: proof.checks.length, decisions: dec?.n ?? 0, trades: tr?.n ?? 0, open: op?.n ?? 0, sources: src?.n ?? 0, equity: pf.equity, returnPct: pf.total_return_pct ?? null, cashPct: pf.equity && pf.cash != null ? (pf.cash / pf.equity) * 100 : null, completed: pf.completed_trades, target: pf.target_trades, largestPct: pf.max_exposure_pct ?? null };
  } catch { return null; }
}

/** The next moment worth counting down to: today's close while open, otherwise the next open. Uses the exchange calendar, so holidays and weekends are skipped. */
export function nextMarketMoment(now = new Date()): { label: string; at: string } {
  const st = defaultCalendar.state(now);
  if (st.state === 'open' && st.session) return { label: 'US market closes in', at: st.session.close.toISOString() };
  if (st.state === 'pre' && st.session) return { label: 'US market opens in', at: st.session.open.toISOString() };
  const next = defaultCalendar.session(defaultCalendar.nextTradingDay(st.date));
  return { label: 'US market opens in', at: (next ?? { open: new Date(now.getTime() + 86_400_000) }).open.toISOString() };
}

let cache: { at: number; v: LandingFacts } | null = null;
/** Cached for 45 s and capped at 1.5 s: a slow or unreachable database must never stop the public home page from rendering. */
export async function landingFacts(): Promise<LandingFacts | null> {
  if (cache && Date.now() - cache.at < 45_000) return cache.v;
  const v = await Promise.race([loadFacts(), new Promise<null>(r => setTimeout(() => r(null), 1500))]);
  if (v) { cache = { at: Date.now(), v }; return v; }
  return cache?.v ?? null; // stale beats nothing
}
