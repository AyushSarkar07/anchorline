/**
 * The Signal Spine: where one opportunity stands on its nine-stage path, derived only from stored records.
 *  done     the stage happened
 *  active   happening now (an order is out, a position is open)
 *  pending  expected next, not yet reached
 *  declined the system chose not to go on (WATCH or REJECT at scoring)
 *  failed   something stopped it (a risk block, a dead link, a rejected or failed order)
 *  na       the path never reaches this stage for this opportunity
 */
export type StageState = 'done' | 'active' | 'pending' | 'declined' | 'failed' | 'na';
export interface Stage { key: string; label: string; state: StageState; at: Date | null; detail: string }

export interface SpineInput {
  decision: 'TRADE' | 'WATCH' | 'REJECT' | string;
  score: number | null;
  sourceName: string; sourceTrust: number | null;
  discoveredAt: Date | string | null; analysedAt?: Date | string | null; scoredAt?: Date | string | null;
  aiAction?: string | null;
  risk: { approved: boolean; checks?: { name: string; passed: boolean; detail?: string }[] } | null;
  orderAt?: Date | string | null;
  trade: null | { status: string; entryAt: Date | string | null; exitAt: Date | string | null; returnPct: number | null; learned: boolean };
  learnedAt?: Date | string | null;
}

const d = (v: Date | string | null | undefined) => (v ? new Date(v) : null);
export const STAGE_LABELS = ['News discovered', 'Source verified', 'AI interpretation', 'Opportunity scored', 'Risk validated', 'Paper order', 'Position monitored', 'Trade closed', 'Source learning'] as const;
const BAD_ORDER = new Set(['rejected', 'cancelled', 'exception', 'broker_not_configured']);

export function spineStages(i: SpineInput): Stage[] {
  const S = (n: number, state: StageState, at: Date | null, detail: string): Stage => ({ key: String(n), label: STAGE_LABELS[n], state, at, detail });
  const out: Stage[] = [];
  const linkCheck = i.risk?.checks?.find(c => c.name === 'news_link_reachable');
  out.push(S(0, 'done', d(i.discoveredAt), i.sourceName));
  out.push(linkCheck && !linkCheck.passed ? S(1, 'failed', d(i.discoveredAt), 'the cited link did not open') : S(1, 'done', d(i.discoveredAt), i.sourceTrust != null ? `trust ${i.sourceTrust.toFixed(2)}` : i.sourceName));
  out.push(S(2, 'done', d(i.analysedAt) ?? d(i.scoredAt), i.aiAction ? `recommends ${i.aiAction}` : 'interpreted'));
  const traded = i.decision === 'TRADE';
  out.push(traded ? S(3, 'done', d(i.scoredAt), `TRADE ${i.score != null ? i.score.toFixed(2) : ''}`.trim()) : S(3, 'declined', d(i.scoredAt), `${i.decision}${i.score != null ? ' ' + i.score.toFixed(2) : ''}`));
  if (!traded) { for (const n of [4, 5, 6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out; }
  // risk
  if (!i.risk) { out.push(S(4, 'pending', null, 'awaiting the risk engine')); for (const n of [5, 6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out; }
  if (!i.risk.approved) {
    const failed = (i.risk.checks ?? []).filter(c => !c.passed).map(c => c.name.replace(/_/g, ' '));
    out.push(S(4, 'failed', d(i.scoredAt), failed.length ? `blocked: ${failed.slice(0, 2).join(', ')}` : 'blocked'));
    for (const n of [5, 6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out;
  }
  out.push(S(4, 'done', d(i.scoredAt), 'all checks passed'));
  const t = i.trade;
  if (!t) { out.push(S(5, 'pending', null, 'not submitted yet')); for (const n of [6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out; }
  if (BAD_ORDER.has(t.status)) { out.push(S(5, 'failed', d(i.orderAt), t.status.replace(/_/g, ' '))); for (const n of [6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out; }
  const filled = ['open', 'partially_filled', 'closing', 'closed'].includes(t.status);
  out.push(filled ? S(5, 'done', d(i.orderAt), 'filled at the broker') : S(5, 'active', d(i.orderAt), 'submitted, waiting for the fill'));
  if (!filled) { for (const n of [6, 7, 8]) out.push(S(n, 'na', null, 'not reached')); return out; }
  const closed = t.status === 'closed';
  out.push(closed ? S(6, 'done', d(t.entryAt), 'held to exit') : S(6, 'active', d(t.entryAt), t.status === 'closing' ? 'closing now' : 'position open'));
  out.push(closed ? S(7, 'done', d(t.exitAt), t.returnPct != null ? `${t.returnPct >= 0 ? '+' : ''}${t.returnPct.toFixed(2)}%` : 'closed') : S(7, 'pending', null, 'before the mandatory exit'));
  out.push(t.learned ? S(8, 'done', d(i.learnedAt) ?? d(t.exitAt), 'scores updated') : closed ? S(8, 'pending', null, 'applies after the close') : S(8, 'na', null, 'after the trade closes'));
  return out;
}

/** One sentence for screen readers and tooltips. */
export function spineSummary(stages: Stage[]): string {
  const done = stages.filter(s => s.state === 'done').length;
  const stop = stages.find(s => s.state === 'declined' || s.state === 'failed');
  const cur = stages.find(s => s.state === 'active' || s.state === 'pending');
  return `${done} of ${stages.length} stages complete${stop ? `; ${stop.state === 'failed' ? 'stopped' : 'declined'} at ${stop.label.toLowerCase()} (${stop.detail})` : cur ? `; now at ${cur.label.toLowerCase()} (${cur.detail})` : ''}`;
}
