import type { AppContext, Analysis } from '@/lib/types';
import { AnalysisSchema } from '@/lib/types';
import { ANALYST_SYSTEM } from '@/adapters/llm';
import { UNIVERSE, isInUniverse } from '@/lib/universe';
import type { Policy } from '@/lib/policy';
import { recordError, uid, audit } from '@/lib/util';
import { llmCost, recordCost } from '@/lib/costs';

export interface AnalyzeSummary { analysed: number; failed: number; skipped_no_llm: number; stale: number }

/** Interpret pending news with the LLM. Structured, validated output; never places orders. */
export async function runAnalysis(ctx: AppContext, policy: Policy, limit = 8): Promise<AnalyzeSummary> {
  const sum: AnalyzeSummary = { analysed: 0, failed: 0, skipped_no_llm: 0, stale: 0 };
  const now = ctx.now();
  const cap = Number(process.env.MAX_LLM_CALLS_PER_DAY ?? 600);
  const since = new Date(now.getTime() - 20 * 3600_000);
  const used = (await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM analyses WHERE mode=$1 AND created_at >= $2`, [ctx.mode, since]))?.n ?? 0;
  if (used >= cap) { await recordError(ctx.db, ctx.mode, 'llm.cap', new Error(`LLM call cap reached (${used}/${cap} in 20 h); more news waits`), { used, cap }, 'warn'); return sum; }
  limit = Math.min(limit, cap - used);
  const pending = await ctx.db.query<any>(
    `SELECT * FROM news_events WHERE mode=$1 AND status='new' ORDER BY published_at DESC LIMIT $2`, [ctx.mode, limit]);
  if (!ctx.llm) {
    sum.skipped_no_llm = pending.length;
    if (pending.length) await recordError(ctx.db, ctx.mode, 'llm', new Error('LLM not configured (no GEMINI_API_KEY or ANTHROPIC_API_KEY), events left unanalysed; no trades will be placed'), { pending: pending.length }, 'warn');
    return sum;
  }
  for (const ev of pending) {
    const ageMin = (now.getTime() - new Date(ev.published_at).getTime()) / 60000;
    if (ageMin > policy.max_news_age_minutes * 2) {
      await ctx.db.query(`UPDATE news_events SET status='skipped', status_note=$2 WHERE id=$1`, [ev.id, `Stale (${Math.round(ageMin)} min old), not analysed`]);
      sum.stale++; continue;
    }
    const allowed = (policy.watchlist.length ? policy.watchlist : Object.keys(UNIVERSE)).filter(t => !policy.blocked_tickers.includes(t));
    const corro = await ctx.db.query<any>(`SELECT headline, url, publisher FROM news_events WHERE mode=$1 AND dup_of=$2`, [ctx.mode, ev.id]);
    const user = `Allowed tickers: ${allowed.join(', ')}\nCurrent time (UTC): ${now.toISOString()}\nPublished (UTC): ${new Date(ev.published_at).toISOString()}\nPublisher: ${ev.publisher}\nTickers tagged by the source: ${(ev.tickers ?? []).join(', ') || '(none, macro/general)'}\nURL: ${ev.url}\n\n<news>\nHEADLINE: ${ev.headline}\n\n${(ev.content ?? '').slice(0, 5000)}\n</news>\n\nOther sources reporting the same event:\n${corro.map((c: any) => `- ${c.publisher}: ${c.headline} (${c.url})`).join('\n') || '(none)'}`;
    try {
      await ctx.db.query(`UPDATE news_events SET status='analysing' WHERE id=$1`, [ev.id]);
      const r = await ctx.llm.structured<Analysis>({ system: ANALYST_SYSTEM, user, schema: AnalysisSchema, toolName: 'record_analysis' });
      const a = normaliseAnalysis(r.data, allowed);
      const aid = uid('ANL');
      await ctx.db.query(`INSERT INTO analyses(id, event_id, mode, model, simulated, output, usage) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [aid, ev.id, ctx.mode, r.model, r.simulated, JSON.stringify(a), JSON.stringify(r.usage)]);
      await ctx.db.query(`UPDATE news_events SET status='analysed', category=COALESCE(category,$2) WHERE id=$1`, [ev.id, a.event_category]);
      const c = llmCost(r.usage);
      await recordCost(ctx.db, { mode: ctx.mode, at: now, category: 'llm', provider: r.model, quantity: r.usage.input_tokens + r.usage.output_tokens, unit: 'tokens', unit_price: null, amount: c.amount, basis: c.basis, ref: `analysis:${aid}` });
      await audit(ctx.db, ctx.mode, 'ai', 'analysis.created', 'news_event', ev.id, { analysis: aid, action: a.recommended_action, simulated: r.simulated });
      sum.analysed++;
    } catch (e) {
      sum.failed++;
      await ctx.db.query(`UPDATE news_events SET status='new', status_note=$2 WHERE id=$1`, [ev.id, `analysis failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`]);
      await recordError(ctx.db, ctx.mode, 'llm.analyse', e, { event: ev.id }, 'warn');
    }
  }
  return sum;
}

/** Defence in depth: never trust model-supplied tickers outside the permitted universe. */
export function normaliseAnalysis(a: Analysis, allowed: string[]): Analysis {
  const ok = new Set(allowed);
  const affected = a.affected.filter(x => isInUniverse(x.ticker) && ok.has(x.ticker));
  let primary = a.primary_ticker && ok.has(a.primary_ticker) ? a.primary_ticker : null;
  if (!primary) primary = affected.find(x => x.relation === 'primary')?.ticker ?? null;
  const out: Analysis = { ...a, affected, primary_ticker: primary };
  if (!primary && out.recommended_action === 'act') out.recommended_action = 'monitor';
  return out;
}
