import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Mode } from './types';

export type Role = 'karthik' | 'anand' | 'family' | 'viewer' | 'auditor';
export const publicReviewEnabled = () => process.env.PUBLIC_REVIEW === '1';
export interface Session { role: Role; family?: string; demoOnly: boolean; exp: number }

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const secret = () => process.env.SESSION_SECRET || '';
const sign = (payload: string) => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function authConfig() {
  const e = process.env;
  const hasSecret = secret().length >= 16;
  const codes: { role: Role; family?: string; code: string }[] = [];
  if (e.KARTHIK_CODE) codes.push({ role: 'karthik', code: e.KARTHIK_CODE });
  if (e.AUDITOR_CODE) codes.push({ role: 'auditor', code: e.AUDITOR_CODE });
  if (e.ANAND_CODE) codes.push({ role: 'anand', code: e.ANAND_CODE });
  for (const pair of (e.FAMILY_CODES ?? '').split(',').map(s => s.trim()).filter(Boolean)) { const [fam, code] = pair.split(':'); if (fam && code) codes.push({ role: 'family', family: fam, code }); }
  return { hasSecret, codes, demoAccess: e.DEMO_ACCESS === '1' };
}

/** Returns a session for the supplied access code, or null. Demo codes only unlock DEMO data. */
export function verifyCode(role: Role, code: string, family?: string): Session | null {
  const cfg = authConfig(); if (!cfg.hasSecret || !code) return null;
  const exp = Date.now() + 12 * 3600_000;
  const hit = cfg.codes.find(c => c.role === role && (role !== 'family' || c.family === family) && safeEq(c.code, code));
  if (hit) return { role, family: hit.family, demoOnly: false, exp };
  if (cfg.demoAccess && safeEq(code, `demo-${role}`)) return { role, family: role === 'family' ? (family || 'fam-01') : undefined, demoOnly: true, exp };
  return null;
}
export function encode(s: Session) { const p = b64(JSON.stringify(s)); return `${p}.${sign(p)}`; }
export function decode(tok: string | undefined): Session | null {
  if (!tok || !secret()) return null; const [p, sig] = tok.split('.'); if (!p || !sig || !safeEq(sig, sign(p))) return null;
  try { const s = JSON.parse(Buffer.from(p, 'base64url').toString()) as Session; if (s.role === 'viewer' && process.env.PUBLIC_REVIEW !== '1') return null; return s.exp > Date.now() ? s : null; } catch { return null; }
}
export async function getSession(): Promise<Session | null> { return decode((await cookies()).get('al_session')?.value); }

export const demoEnabled = () => process.env.DEMO_ACCESS === '1';
export async function getMode(session: Session | null): Promise<Mode> {
  if (!demoEnabled()) return 'live'; // production: the dashboard is always the live pilot
  if (session?.demoOnly) return 'demo';
  const m = (await cookies()).get('al_mode')?.value;
  return m === 'demo' ? 'demo' : 'live';
}

/** Gate a page. `allow` lists roles that may view it; anything else is redirected — never rendered. */
export async function requireRole(...allow: Role[]): Promise<{ session: Session; mode: Mode }> {
  const session = await getSession();
  if (!session) redirect(publicReviewEnabled() ? '/review' : '/login');
  if (!allow.includes(session.role)) redirect(homeFor(session.role));
  return { session, mode: await getMode(session) };
}
export const homeFor = (r: Role) => (r === 'karthik' || r === 'viewer' || r === 'auditor' ? '/ops' : r === 'anand' ? '/owner' : '/family');
