export interface RiskCheck { name: string; passed: boolean; detail?: string }

const age = (sec: number) => { const m = Math.round(sec / 60); return m >= 120 ? `${Math.floor(m / 60)} h ${m % 60} min` : m >= 1 ? `${m} min` : `${sec} s`; };
/** Plain wording for the few details the engine writes in raw units (for example "aged 63087s (max 180s)"). */
export function humanDetail(d: string | undefined): string {
  return String(d ?? '').replace(/aged (\d+)s \(max (\d+)s\)/g, (_m, a, b) => `last price is ${age(Number(a))} old (limit ${age(Number(b))})`)
    .replace(/\$(\d{4,})\.(\d{2})\b/g, (_m, i, f) => '$' + Number(i).toLocaleString('en-US') + '.' + f);
}
/**
 * The engine fails closed: when no permissible size exists, the size-dependent checks (exposure, cash) are marked failed
 * even though they were never really tested. Show those as "not evaluated", and list as blocking only what actually stopped the trade.
 */
export function splitChecks(checks: RiskCheck[] | undefined) {
  const all = checks ?? []; const noSize = all.some(c => c.name === 'quantity_positive' && !c.passed);
  const dependent = (c: RiskCheck) => noSize && /exposure|cash|notional/.test(c.name);
  return { blocking: all.filter(c => !c.passed && !dependent(c)), notEvaluated: all.filter(c => !c.passed && dependent(c)), passed: all.filter(c => c.passed) };
}
