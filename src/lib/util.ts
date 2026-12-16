import crypto from 'node:crypto';
import type { Db } from './db';
import type { Mode } from './types';

export const uid = (prefix: string) => `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'at', 'by', 'with', 'as', 'its', 'is', 'announces', 'announce', 'reports', 'report']);
export const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9$%. ]+/g, ' ').split(/\s+/).filter(t => t && !STOP.has(t));
export function jaccard(a: string, b: string): number {
  const A = new Set(tokens(a)); const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}
export const fingerprint = (headline: string, ticker: string) => sha(`${ticker}|${tokens(headline).sort().join(' ')}`);

export const round = (n: number, d = 2) => { const f = 10 ** d; return Math.round((n + Number.EPSILON) * f) / f; };
export const usd = (n: number | null | undefined, d = 2) => n == null || Number.isNaN(n) ? 'n/a' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const pctf = (n: number | null | undefined, d = 2) => n == null || Number.isNaN(n) ? 'n/a' : `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;

const REDACT = [/(APCA[-_A-Z]*|api[-_ ]?key|secret|password|authorization|x-api-key)(["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi, /\b(PK|AK|sk-ant-)[A-Za-z0-9_-]{12,}/g];
export const redact = (s: string) => REDACT.reduce((acc, re) => acc.replace(re, (_m, a = '') => `${a}${'=<redacted>'}`), s);

export async function audit(db: Db, mode: Mode, actor: string, action: string, entity?: string, entityId?: string, detail?: unknown) {
  await db.query(`INSERT INTO audit_events(mode, actor, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
    [mode, actor, action, entity ?? null, entityId ?? null, detail === undefined ? null : JSON.stringify(detail)]);
}
export async function recordError(db: Db, mode: Mode, component: string, err: unknown, detail?: unknown, severity: 'error' | 'warn' = 'error') {
  const msg = redact(err instanceof Error ? err.message : String(err));
  await db.query(`INSERT INTO system_errors(mode, component, message, detail, severity) VALUES ($1,$2,$3,$4,$5)`, [mode, component, msg, detail === undefined ? null : JSON.stringify(detail), severity]);
}
export const safeJson = (v: unknown) => JSON.stringify(v, (_k, x) => (x instanceof Date ? x.toISOString() : x));
