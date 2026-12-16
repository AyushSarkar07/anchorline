import type { AppContext, NewsSource } from '@/lib/types';
import { priorFor, scoreOf, confidenceOf } from '@/lib/reliability';

/** Make sure every adapter has a `sources` row and a mode-specific stats row seeded from its base trust prior. */
export async function syncSources(ctx: AppContext, sources: NewsSource[] = ctx.sources) {
  for (const s of sources) {
    await ctx.db.query(
      `INSERT INTO sources(id, name, kind, url, base_trust) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind, url=EXCLUDED.url`,
      [s.id, s.name, s.kind, s.url ?? null, s.baseTrust]);
    const pr = priorFor(s.baseTrust);
    await ctx.db.query(
      `INSERT INTO source_stats(source_id, mode, alpha, beta, score, confidence) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (source_id, mode) DO NOTHING`,
      [s.id, ctx.mode, pr.alpha, pr.beta, scoreOf(pr), confidenceOf(pr)]);
  }
}

export async function sourceTrust(ctx: AppContext, sourceId: string): Promise<{ score: number; confidence: number } | null> {
  const r = await ctx.db.one<{ score: number; confidence: number }>('SELECT score, confidence FROM source_stats WHERE source_id=$1 AND mode=$2', [sourceId, ctx.mode]);
  return r ?? null;
}
