import type { Db } from './db';
import type { Mode } from './types';
import { spineStages, type Stage } from './spine';

export interface FeedItem {
  id: string; ticker: string; decision: string; score: number; status: string; policyVersion: number; createdAt: Date;
  headline: string; url: string; publisher: string | null; source: string; sourceTrust: number | null; publishedAt: Date | null; discoveredAt: Date;
  ai: { what_happened?: string; thesis?: string; recommended_action?: string; expected_direction?: string; materiality?: number } | null;
  reasons: string[]; risk: { approved: boolean; checks: { name: string; passed: boolean; detail?: string }[]; qty?: number } | null;
  trade: null | { id: string; status: string; entryAt: Date | null; exitAt: Date | null; entryPrice: number | null; exitPrice: number | null; pnl: number | null; returnPct: number | null; thesisCorrect: boolean | null; deadlineAt: Date | null; orders: number; fills: number };
  stages: Stage[];
  /** Four honest rungs: a recommendation is not an order, an order is not a fill, a fill is not a completed trade. */
  ladder: { label: string; on: boolean; detail: string }[];
}

export async function loadFeed(db: Db, mode: Mode, opts: { limit?: number; decision?: string | null } = {}): Promise<FeedItem[]> {
  const rows = await db.query<any>(
    `SELECT o.id, o.ticker, o.decision, o.score, o.status, o.policy_version, o.created_at, o.risk_result, o.source_trust, o.reasons,
            e.headline, e.url, e.publisher, e.published_at, e.discovered_at, e.source_id, s.name AS source,
            an.created_at AS analysed_at, an.output AS ai,
            t.id AS trade_id, t.status AS trade_status, t.entry_at, t.exit_at, t.entry_price, t.exit_price, t.realised_pnl, t.return_pct, t.thesis_correct, t.deadline_at,
            (t.source_scores_after IS NOT NULL) AS learned,
            (SELECT MIN(x.submitted_at) FROM orders x WHERE x.trade_id=t.id) AS order_at,
            (SELECT COUNT(*)::int FROM orders x WHERE x.trade_id=t.id) AS n_orders,
            (SELECT COUNT(*)::int FROM fills f JOIN orders x ON x.id=f.order_id WHERE x.trade_id=t.id) AS n_fills
       FROM opportunities o JOIN news_events e ON e.id=o.event_id JOIN sources s ON s.id=e.source_id
       LEFT JOIN analyses an ON an.id=o.analysis_id LEFT JOIN trades t ON t.opportunity_id=o.id
      WHERE o.mode=$1 ${opts.decision ? 'AND o.decision=$2' : ''} ORDER BY o.created_at DESC LIMIT ${Number(opts.limit ?? 100)}`,
    opts.decision ? [mode, opts.decision] : [mode]);
  return rows.map((r: any): FeedItem => {
    const trust = r.source_trust && r.source_id != null ? Number(r.source_trust[r.source_id]) : null;
    const trade = r.trade_id ? { id: r.trade_id, status: r.trade_status, entryAt: r.entry_at, exitAt: r.exit_at, entryPrice: r.entry_price != null ? Number(r.entry_price) : null, exitPrice: r.exit_price != null ? Number(r.exit_price) : null, pnl: r.realised_pnl != null ? Number(r.realised_pnl) : null, returnPct: r.return_pct != null ? Number(r.return_pct) : null, thesisCorrect: r.thesis_correct, deadlineAt: r.deadline_at, orders: r.n_orders ?? 0, fills: r.n_fills ?? 0 } : null;
    const stages = spineStages({ decision: r.decision, score: Number(r.score), sourceName: r.source, sourceTrust: Number.isFinite(trust) ? trust : null, discoveredAt: r.discovered_at, analysedAt: r.analysed_at, scoredAt: r.created_at, aiAction: r.ai?.recommended_action ?? null, risk: r.risk_result, orderAt: r.order_at, trade: trade ? { status: trade.status, entryAt: trade.entryAt, exitAt: trade.exitAt, returnPct: trade.returnPct, learned: !!r.learned } : null });
    const filled = trade && ['open', 'partially_filled', 'closing', 'closed'].includes(trade.status);
    const ladder = [
      { label: 'Recommended', on: r.decision === 'TRADE', detail: r.decision === 'TRADE' ? 'score cleared the threshold' : `${String(r.decision).toLowerCase()}: no order intended` },
      { label: 'Order submitted', on: !!trade && trade.orders > 0, detail: trade && trade.orders > 0 ? `${trade.orders} order${trade.orders === 1 ? '' : 's'} sent to the paper broker` : r.risk_result && !r.risk_result.approved ? 'blocked before an order' : 'no order sent' },
      { label: 'Filled', on: !!filled, detail: filled ? `${trade!.fills} fill record${trade!.fills === 1 ? '' : 's'} from the broker` : 'no fill' },
      { label: 'Completed', on: trade?.status === 'closed', detail: trade?.status === 'closed' ? `closed${trade.returnPct != null ? ` at ${trade.returnPct >= 0 ? '+' : ''}${trade.returnPct.toFixed(2)}%` : ''}` : filled ? 'position still open' : 'not completed' },
    ];
    return { id: r.id, ticker: r.ticker, decision: r.decision, score: Number(r.score), status: r.status, policyVersion: Number(r.policy_version), createdAt: r.created_at, headline: r.headline, url: r.url, publisher: r.publisher, source: r.source, sourceTrust: Number.isFinite(trust) ? trust : null, publishedAt: r.published_at, discoveredAt: r.discovered_at, ai: r.ai ?? null, reasons: (r.reasons ?? []) as string[], risk: r.risk_result ?? null, trade, stages, ladder };
  });
}
