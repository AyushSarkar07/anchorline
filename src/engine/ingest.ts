import type { AppContext, RawNewsItem } from '@/lib/types';
import type { Policy } from '@/lib/policy';
import { fingerprint, jaccard, recordError, uid, audit } from '@/lib/util';
import { isInUniverse } from '@/lib/universe';
import { recordCost } from '@/lib/costs';

export interface IngestSummary { fetched: number; inserted: number; duplicates: number; skipped: number; per_source: Record<string, { fetched: number; error?: string }> }

/** Discover news from every enabled source. One failing source never blocks the others. */
export async function runIngest(ctx: AppContext, policy: Policy, lookbackHours = 36): Promise<IngestSummary> {
  const now = ctx.now();
  const since = new Date(now.getTime() - lookbackHours * 3600_000);
  const sum: IngestSummary = { fetched: 0, inserted: 0, duplicates: 0, skipped: 0, per_source: {} };
  for (const src of ctx.sources) {
    if (policy.disabled_sources.includes(src.id)) { sum.per_source[src.id] = { fetched: 0, error: 'disabled by policy' }; continue; }
    let items: RawNewsItem[] = [];
    try {
      items = await src.fetch(since);
      await recordCost(ctx.db, { mode: ctx.mode, at: now, category: 'news_calls', provider: src.name, quantity: 1, unit: 'request', ...(process.env.NEWS_DATA_DAILY_USD === '0' ? { unit_price: 0, basis: 'estimated' as const } : { basis: 'unverified' as const }), ref: `${src.id}:${now.toISOString()}` });
    } catch (e) {
      sum.per_source[src.id] = { fetched: 0, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
      await recordError(ctx.db, ctx.mode, `news:${src.id}`, e, undefined, 'warn');
      continue;
    }
    sum.per_source[src.id] = { fetched: items.length };
    sum.fetched += items.length;
    for (const it of items) {
      const tickers = it.tickers.filter(isInUniverse);
      if (!tickers.length && src.kind !== 'macro') { sum.skipped++; continue; }
      const r = await insertEvent(ctx, src.id, it, tickers, now);
      if (r === 'inserted') sum.inserted++; else if (r === 'duplicate') sum.duplicates++; else sum.skipped++;
    }
  }
  return sum;
}

export async function insertEvent(ctx: AppContext, sourceId: string, it: RawNewsItem, tickers: string[], discoveredAt: Date): Promise<'inserted' | 'duplicate' | 'skipped'> {
  const dup = await ctx.db.one('SELECT id FROM news_events WHERE mode=$1 AND source_id=$2 AND external_id=$3', [ctx.mode, sourceId, it.externalId]);
  if (dup) return 'skipped';
  if (!it.url || !/^https?:\/\//.test(it.url)) return 'skipped'; // no traceable URL → not usable evidence
  const fp = fingerprint(it.headline, tickers[0] ?? 'MACRO');
  // near-duplicate search over the last 48h (same fingerprint, or same ticker + high headline similarity)
  const recent = await ctx.db.query<{ id: string; headline: string; tickers: string[]; fingerprint: string; dup_of: string | null; source_id: string }>(
    `SELECT id, headline, tickers, fingerprint, dup_of, source_id FROM news_events WHERE mode=$1 AND published_at > $2 AND status <> 'error' ORDER BY published_at ASC`,
    [ctx.mode, new Date(it.publishedAt.getTime() - 48 * 3600_000)]);
  let dupOf: string | null = null;
  for (const r of recent) {
    const shared = tickers.length === 0 || (r.tickers ?? []).some(t => tickers.includes(t));
    if (r.fingerprint === fp || (shared && jaccard(r.headline, it.headline) >= 0.72)) { dupOf = r.dup_of ?? r.id; break; }
  }
  const id = uid('EVT');
  await ctx.db.query(
    `INSERT INTO news_events(id, mode, source_id, external_id, headline, url, publisher, published_at, discovered_at, tickers, category, content, fingerprint, status, dup_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, ctx.mode, sourceId, it.externalId, it.headline.slice(0, 500), it.url, it.publisher, it.publishedAt, discoveredAt, JSON.stringify(tickers), it.category ?? null, (it.content ?? '').slice(0, 8000), fp, dupOf ? 'duplicate' : 'new', dupOf]);
  if (dupOf) { await audit(ctx.db, ctx.mode, 'system', 'news.duplicate', 'news_event', id, { dup_of: dupOf, source: sourceId }); return 'duplicate'; }
  return 'inserted';
}
