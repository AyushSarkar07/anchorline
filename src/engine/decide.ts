import type { AppContext, Analysis } from '@/lib/types';
import type { Policy } from '@/lib/policy';
import { scoreOpportunity } from '@/lib/scoring';
import { contributions as splitCredit } from '@/lib/reliability';
import { audit, recordError, uid } from '@/lib/util';
import { executeEntry } from './execute';

export interface DecideSummary { evaluated: number; trade: number; watch: number; reject: number; orders: number; blocked: number }

/** Score every analysed event + re-score open WATCH items; place orders only for TRADE decisions that pass the risk engine. */
export async function runDecisions(ctx: AppContext, policy: Policy, policyVersion: number): Promise<DecideSummary> {
  const sum: DecideSummary = { evaluated: 0, trade: 0, watch: 0, reject: 0, orders: 0, blocked: 0 };
  const now = ctx.now();

  // 1) New analyses with no opportunity yet
  const fresh = await ctx.db.query<any>(
    `SELECT a.id AS analysis_id, a.output, a.simulated, e.* FROM analyses a JOIN news_events e ON e.id=a.event_id
     WHERE a.mode=$1 AND e.status='analysed' AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.analysis_id=a.id) ORDER BY e.published_at DESC`, [ctx.mode]);
  // 2) WATCH items still inside their freshness window → re-score with current market confirmation
  const watching = await ctx.db.query<any>(
    `SELECT o.id AS opp_id, a.id AS analysis_id, a.output, a.simulated, e.* FROM opportunities o JOIN analyses a ON a.id=o.analysis_id JOIN news_events e ON e.id=o.event_id
     WHERE o.mode=$1 AND o.decision='WATCH' AND o.status='eligible' AND e.published_at > $2`, [ctx.mode, new Date(now.getTime() - policy.max_news_age_minutes * 60_000)]);

  type Cand = { row: any; oppId?: string; score: ReturnType<typeof scoreOpportunity>; analysis: Analysis; ticker: string; trust: Record<string, number>; contrib: Record<string, number> };
  const cands: Cand[] = [];
  for (const row of [...fresh, ...watching.map(w => ({ ...w, reeval: true }))]) {
    const analysis = row.output as Analysis;
    const ticker = analysis.primary_ticker;
    if (!ticker) {
      await ctx.db.query(`UPDATE news_events SET status_note=$2 WHERE id=$1`, [row.id, 'Analysed. No tradable ticker identified; nothing to evaluate']);
      continue;
    }
    try {
      // source trust + corroboration
      const dups = await ctx.db.query<any>(`SELECT DISTINCT source_id FROM news_events WHERE mode=$1 AND dup_of=$2 AND source_id <> $3`, [ctx.mode, row.id, row.source_id]);
      const ids = [row.source_id, ...dups.map((d: any) => d.source_id)];
      const stats = await ctx.db.query<any>(`SELECT source_id, score FROM source_stats WHERE mode=$1 AND source_id = ANY($2)`, [ctx.mode, ids]);
      const trust: Record<string, number> = Object.fromEntries(stats.map((s: any) => [s.source_id, Number(s.score)]));
      const primaryTrust = trust[row.source_id] ?? 0;
      // market confirmation: move since the news was published
      let move: number | null = null;
      if (ctx.broker) {
        try {
          const [ref, q] = await Promise.all([ctx.broker.getReferencePrice(ticker, new Date(row.published_at)), ctx.broker.getQuote(ticker)]);
          if (ref && q && ref > 0) move = (q.price / ref - 1) * 100;
        } catch (e) { await recordError(ctx.db, ctx.mode, 'broker.market_confirmation', e, { ticker }, 'warn'); }
      }
      const score = scoreOpportunity({ analysis, source_trust: primaryTrust, published_at: new Date(row.published_at), now, corroborating_sources: dups.length, price_move_since_news_pct: move, policy });
      const contrib = splitCredit(row.source_id, dups.map((d: any) => ({ id: d.source_id, trust: trust[d.source_id] ?? 0.3 })));
      cands.push({ row, oppId: row.opp_id, score, analysis, ticker, trust: Object.fromEntries(ids.map(i => [i, trust[i] ?? 0])), contrib });
    } catch (e) { await recordError(ctx.db, ctx.mode, 'decide.score', e, { event: row.id }); }
  }
  // best opportunities get capital first
  cands.sort((a, b) => b.score.score - a.score.score);

  for (const c of cands) {
    sum.evaluated++;
    const d = c.score.decision;
    let oppId = c.oppId;
    if (oppId) {
      await ctx.db.query(`UPDATE opportunities SET decision=$2, score=$3, components=$4, reasons=$5, policy_version=$6, source_trust=$7, contributions=$8 WHERE id=$1`,
        [oppId, d, c.score.score, JSON.stringify(c.score.components), JSON.stringify(c.score.reasons), policyVersion, JSON.stringify(c.trust), JSON.stringify(c.contrib)]);
    } else {
      oppId = uid('OPP');
      await ctx.db.query(
        `INSERT INTO opportunities(id, mode, event_id, analysis_id, ticker, decision, score, components, reasons, policy_version, source_trust, contributions, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (mode, event_id, ticker) DO NOTHING`,
        [oppId, ctx.mode, c.row.id, c.row.analysis_id, c.ticker, d, c.score.score, JSON.stringify(c.score.components), JSON.stringify(c.score.reasons), policyVersion, JSON.stringify(c.trust), JSON.stringify(c.contrib), d === 'TRADE' ? 'eligible' : d === 'WATCH' ? 'eligible' : 'rejected']);
      for (const sid of Object.keys(c.contrib)) await ctx.db.query(`UPDATE source_stats SET considered=considered+1 WHERE source_id=$1 AND mode=$2`, [sid, ctx.mode]);
      const exists = await ctx.db.one<any>('SELECT id FROM opportunities WHERE id=$1', [oppId]);
      if (!exists) continue; // concurrent duplicate
    }
    if (d === 'REJECT') { await ctx.db.query(`UPDATE opportunities SET status='rejected' WHERE id=$1`, [oppId]); sum.reject++; }
    else if (d === 'WATCH') sum.watch++;
    else {
      sum.trade++;
      const opp = await ctx.db.one<any>('SELECT * FROM opportunities WHERE id=$1', [oppId]);
      const r = await executeEntry(ctx, policy, policyVersion, opp, c.row, c.analysis);
      if (r.status === 'submitted') sum.orders++; else sum.blocked++;
    }
    await audit(ctx.db, ctx.mode, 'system', `opportunity.${d.toLowerCase()}`, 'opportunity', oppId, { ticker: c.ticker, score: c.score.score });
  }
  return sum;
}
