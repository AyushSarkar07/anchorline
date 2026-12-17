import type { Policy } from './policy';

/** Structured LLM interpretation (validated upstream by zod). */
export interface AnalysisLite {
  sentiment: 'positive' | 'negative' | 'ambiguous';
  expected_direction: 'up' | 'down' | 'flat';
  materiality: number;
  priced_in_risk: number;
  contradiction_level: number;
  direction_clarity: number;
  relevance: number;
  recommended_action: 'act' | 'monitor' | 'reject';
}

export interface ScoreInput {
  analysis: AnalysisLite;
  source_trust: number;            // smoothed reliability of the primary source at decision time
  published_at: Date;
  now: Date;
  corroborating_sources: number;   // distinct *other* sources reporting the same event/ticker
  price_move_since_news_pct: number | null; // signed; null = unavailable
  policy: Policy;
}
export interface Component { key: string; label: string; weight: number; value: number; contribution: number; explanation: string }
export interface ScoreResult {
  score: number;
  components: Component[];
  contradiction_penalty: number;
  decision: 'TRADE' | 'WATCH' | 'REJECT';
  reasons: string[];
}

export const WEIGHTS = {
  source_credibility: 0.20, materiality: 0.20, novelty: 0.12, relation_strength: 0.12,
  directional_clarity: 0.12, corroboration: 0.10, market_confirmation: 0.14,
} as const;
export const CONTRADICTION_WEIGHT = 0.25;
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

export function scoreOpportunity(i: ScoreInput): ScoreResult {
  const a = i.analysis; const p = i.policy;
  const ageMin = Math.max(0, (i.now.getTime() - i.published_at.getTime()) / 60000);
  // Novelty: full credit under 30 min, linear decay to 0 at policy max age; priced-in risk reduces it.
  const fresh = ageMin <= 30 ? 1 : clamp(1 - (ageMin - 30) / Math.max(1, p.max_news_age_minutes - 30));
  const novelty = clamp(fresh * (1 - 0.7 * a.priced_in_risk));
  const corro = i.corroborating_sources <= 0 ? 0.25 : i.corroborating_sources === 1 ? 0.65 : 1;

  let market = 0.4; let marketNote = 'No intraday price confirmation available (neutral 0.40).';
  if (i.price_move_since_news_pct !== null) {
    const m = i.price_move_since_news_pct; const want = a.expected_direction === 'down' ? -1 : 1;
    const aligned = m * want;
    if (aligned > p.max_move_since_news_pct) { market = 0.15; marketNote = `Price already moved ${m.toFixed(2)}% (above the ${p.max_move_since_news_pct}% limit), so it is likely priced in.`; }
    else if (aligned >= 0.3) { market = clamp(0.6 + aligned / (p.max_move_since_news_pct * 2.5)); marketNote = `Price moved ${m.toFixed(2)}% in the expected direction: confirmation without chasing.`; }
    else if (aligned > -0.3) { market = 0.45; marketNote = `Price ${m.toFixed(2)}% since news: flat, unconfirmed.`; }
    else { market = 0.1; marketNote = `Price moved ${m.toFixed(2)}% against the thesis.`; }
  }

  const raw: Omit<Component, 'contribution'>[] = [
    { key: 'source_credibility', label: 'Source credibility', weight: WEIGHTS.source_credibility, value: clamp(i.source_trust), explanation: `Smoothed reliability of the source at decision time = ${i.source_trust.toFixed(2)} (base trust blended with its measured hit-rate).` },
    { key: 'materiality', label: 'Event materiality', weight: WEIGHTS.materiality, value: clamp(a.materiality), explanation: `LLM-assessed materiality ${a.materiality.toFixed(2)}.` },
    { key: 'novelty', label: 'Novelty / freshness', weight: WEIGHTS.novelty, value: novelty, explanation: `Published ${Math.round(ageMin)} min ago; priced-in risk ${a.priced_in_risk.toFixed(2)}.` },
    { key: 'relation_strength', label: 'Company-event link', weight: WEIGHTS.relation_strength, value: clamp(a.relevance), explanation: `Strength of link between the event and the ticker ${a.relevance.toFixed(2)}.` },
    { key: 'directional_clarity', label: 'Directional clarity', weight: WEIGHTS.directional_clarity, value: clamp(a.direction_clarity), explanation: `Clarity of the expected move ${a.direction_clarity.toFixed(2)}.` },
    { key: 'corroboration', label: 'Corroboration', weight: WEIGHTS.corroboration, value: corro, explanation: `${i.corroborating_sources} independent source(s) corroborate the event.` },
    { key: 'market_confirmation', label: 'Market confirmation', weight: WEIGHTS.market_confirmation, value: market, explanation: marketNote },
  ];
  const components: Component[] = raw.map(c => ({ ...c, contribution: c.weight * c.value }));
  const penalty = CONTRADICTION_WEIGHT * clamp(a.contradiction_level);
  const score = clamp(components.reduce((s, c) => s + c.contribution, 0) - penalty);

  const reasons: string[] = [];
  const hardBlock: string[] = [];
  if (a.recommended_action !== 'act') hardBlock.push(`LLM recommended '${a.recommended_action}', not 'act'.`);
  if (a.expected_direction !== 'up') hardBlock.push(`Expected direction is '${a.expected_direction}'; the pilot is long-only, so there is nothing to buy.`);
  if (a.materiality < p.min_materiality) hardBlock.push(`Materiality ${a.materiality.toFixed(2)} below minimum ${p.min_materiality}.`);
  if (i.source_trust < p.min_source_trust) hardBlock.push(`Source trust ${i.source_trust.toFixed(2)} below minimum ${p.min_source_trust}.`);
  if (ageMin > p.max_news_age_minutes) hardBlock.push(`News is ${Math.round(ageMin)} min old (max ${p.max_news_age_minutes}).`);
  if (a.contradiction_level >= 0.6) hardBlock.push(`Contradictory evidence level ${a.contradiction_level.toFixed(2)} is high.`);
  if (market <= 0.15 && i.price_move_since_news_pct !== null) hardBlock.push(marketNote);

  let decision: ScoreResult['decision'];
  if (hardBlock.length === 0 && score >= p.min_score) { decision = 'TRADE'; reasons.push(`Score ${score.toFixed(3)} ≥ entry threshold ${p.min_score}.`); }
  else if (score >= p.watch_score && a.expected_direction === 'up' && a.recommended_action !== 'reject') {
    decision = 'WATCH';
    reasons.push(score < p.min_score ? `Score ${score.toFixed(3)} below entry threshold ${p.min_score} (watch ≥ ${p.watch_score}).` : 'Score cleared threshold but a hard gate blocked entry.');
    reasons.push(...hardBlock);
  } else {
    decision = 'REJECT';
    reasons.push(score >= p.watch_score ? `Score ${score.toFixed(3)} is above the watch threshold ${p.watch_score}, but the decision is REJECT because of the gate below.` : `Score ${score.toFixed(3)} below watch threshold ${p.watch_score}.`);
    reasons.push(...hardBlock);
  }
  return { score, components, contradiction_penalty: penalty, decision, reasons };
}
