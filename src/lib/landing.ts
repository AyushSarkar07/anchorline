import { getDb } from './db';
import { complianceProof } from './compliance';

export interface LandingFacts { cycleMinutes: number | null; passing: number; total: number; decisions: number; trades: number; open: number; sources: number }

/** A few live numbers for the public home page. Any failure returns null and the page simply omits them. */
export async function landingFacts(): Promise<LandingFacts | null> {
  try {
    const db = await getDb(); const now = new Date();
    const [proof, last, dec, tr, op, src] = await Promise.all([
      complianceProof(db, 'live', now),
      db.one<any>(`SELECT MAX(finished_at) AS t FROM job_runs WHERE status='ok' AND slot NOT LIKE 'demo-%'`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM opportunities WHERE mode='live'`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode='live' AND status NOT IN ('rejected','cancelled')`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM trades WHERE mode='live' AND status IN ('open','partially_filled','closing')`),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM source_stats WHERE mode='live'`),
    ]);
    return { cycleMinutes: last?.t ? Math.max(0, Math.round((now.getTime() - new Date(last.t).getTime()) / 60000)) : null, passing: proof.passing, total: proof.checks.length, decisions: dec?.n ?? 0, trades: tr?.n ?? 0, open: op?.n ?? 0, sources: src?.n ?? 0 };
  } catch { return null; }
}
