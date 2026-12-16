/**
 * Source reliability: Beta-Binomial posterior over "the source's trade thesis is directionally right".
 *   prior   : Beta(a0, b0) with mean = base_trust and strength PRIOR_STRENGTH pseudo-observations
 *   update  : on each closed trade, add the source's *contribution weight* w (0..1) to alpha if the
 *             thesis was supported, else to beta  (so shared credit/blame is proportional)
 *   score   : posterior mean  alpha / (alpha + beta)         ← the influence used at decision time
 *   confidence : n_eff / (n_eff + PRIOR_STRENGTH)            ← how much evidence backs the score
 * A single win therefore cannot make a source the most trusted one.
 */
export const PRIOR_STRENGTH = 6;

export interface Posterior { alpha: number; beta: number }
export const priorFor = (baseTrust: number): Posterior => ({ alpha: baseTrust * PRIOR_STRENGTH, beta: (1 - baseTrust) * PRIOR_STRENGTH });
export const scoreOf = (p: Posterior) => p.alpha / (p.alpha + p.beta);
export const nEff = (p: Posterior) => Math.max(0, p.alpha + p.beta - PRIOR_STRENGTH);
export const confidenceOf = (p: Posterior) => { const n = nEff(p); return n / (n + PRIOR_STRENGTH); };

export function update(p: Posterior, weight: number, supported: boolean): Posterior {
  const w = Math.min(1, Math.max(0, weight));
  return supported ? { alpha: p.alpha + w, beta: p.beta } : { alpha: p.alpha, beta: p.beta + w };
}

/**
 * Split credit among the sources behind one trade. Primary source gets PRIMARY_SHARE, corroborating sources
 * split the remainder in proportion to their trust at decision time. Weights sum to 1.
 */
export const PRIMARY_SHARE = 0.6;
export function contributions(primary: string, others: { id: string; trust: number }[]): Record<string, number> {
  const uniqueOthers = others.filter(o => o.id !== primary);
  if (uniqueOthers.length === 0) return { [primary]: 1 };
  const total = uniqueOthers.reduce((s, o) => s + Math.max(o.trust, 0.01), 0);
  const out: Record<string, number> = { [primary]: PRIMARY_SHARE };
  for (const o of uniqueOthers) out[o.id] = (out[o.id] ?? 0) + (1 - PRIMARY_SHARE) * (Math.max(o.trust, 0.01) / total);
  return out;
}
