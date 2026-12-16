import type { AppContext } from '@/lib/types';
import { confidenceOf, scoreOf, update, type Posterior } from '@/lib/reliability';
import { audit } from '@/lib/util';

/**
 * After a trade closes: compare the realised result with the expected direction and update every contributing
 * source's Beta posterior in proportion to its contribution. The score used when the trade was opened stays frozen
 * in trades.source_scores_at_entry; the post-trade scores are stored separately in trades.source_scores_after.
 */
export async function learnFromClosedTrade(ctx: AppContext, tradeId: string) {
  const t = await ctx.db.one<any>('SELECT * FROM trades WHERE id=$1', [tradeId]);
  if (!t || t.status !== 'closed' || t.source_scores_after) return; // idempotent
  const opp = await ctx.db.one<any>('SELECT contributions FROM opportunities WHERE id=$1', [t.opportunity_id]);
  const contributions: Record<string, number> = opp?.contributions ?? {};
  const supported = Number(t.return_pct) > 0; // long-only thesis "up": supported iff price rose net of entry/exit fills
  const after: Record<string, { before: number; after: number; confidence: number; weight: number }> = {};
  await ctx.db.tx(async db => {
    for (const [sid, w] of Object.entries(contributions)) {
      const s = await db.one<any>('SELECT * FROM source_stats WHERE source_id=$1 AND mode=$2', [sid, ctx.mode]);
      if (!s) continue;
      const before = Number(s.score);
      const post: Posterior = update({ alpha: Number(s.alpha), beta: Number(s.beta) }, w, supported);
      const score = scoreOf(post); const conf = confidenceOf(post);
      await db.query(
        `UPDATE source_stats SET alpha=$3, beta=$4, score=$5, confidence=$6, completed=completed+$7, wins=wins+$8, losses=losses+$9, sum_return=sum_return+$10, updated_at=$11 WHERE source_id=$1 AND mode=$2`,
        [sid, ctx.mode, post.alpha, post.beta, score, conf, w, supported ? w : 0, supported ? 0 : w, w * Number(t.return_pct), ctx.now()]);
      await db.query(
        `INSERT INTO source_score_history(source_id, mode, trade_id, score_before, score_after, confidence_after, contribution, outcome, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [sid, ctx.mode, tradeId, before, score, conf, w, supported ? 'thesis_supported' : 'thesis_not_supported', ctx.now()]);
      after[sid] = { before, after: score, confidence: conf, weight: w };
    }
    await db.query('UPDATE trades SET source_scores_after=$2 WHERE id=$1', [tradeId, JSON.stringify(after)]);
  });
  await audit(ctx.db, ctx.mode, 'system', 'learning.updated', 'trade', tradeId, { supported, after });
}
