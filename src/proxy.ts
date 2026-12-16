import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Edge-of-app access control: unauthenticated or wrong-role requests get a real HTTP 307 before any page renders
 * (the page-level requireRole() stays as defence in depth). Signature check mirrors lib/auth.ts.
 */
function session(tok: string | undefined): { role: 'karthik' | 'anand' | 'family' } | null {
  const secret = process.env.SESSION_SECRET || '';
  if (!tok || secret.length < 16) return null;
  const [p, sig] = tok.split('.'); if (!p || !sig) return null;
  const want = crypto.createHmac('sha256', secret).update(p).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const s = JSON.parse(Buffer.from(p, 'base64url').toString()); return s.exp > Date.now() ? s : null; } catch { return null; }
}
const home = (r: string) => (r === 'karthik' ? '/ops' : r === 'anand' ? '/owner' : '/family');

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const s = session(req.cookies.get('al_session')?.value);
  if (!s) return NextResponse.redirect(new URL('/login', req.url));
  const allowed = pathname.startsWith('/ops') ? ['karthik'] : pathname.startsWith('/owner') ? ['karthik', 'anand'] : pathname.startsWith('/family') ? ['family'] : [];
  if (!allowed.includes(s.role)) return NextResponse.redirect(new URL(home(s.role), req.url));
  return NextResponse.next();
}
export const config = { matcher: ['/ops/:path*', '/owner', '/family'] };
