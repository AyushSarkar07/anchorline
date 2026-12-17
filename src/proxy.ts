import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { rolesFor, homeFor, type AccessRole } from '@/lib/access';

/**
 * Edge-of-app access control: unauthenticated or wrong-role requests get a real HTTP 307 before any page renders
 * (the page-level requireRole() stays as defence in depth). Signature check mirrors lib/auth.ts.
 */
function session(tok: string | undefined): { role: string } | null {
  const secret = process.env.SESSION_SECRET || '';
  if (!tok || secret.length < 16) return null;
  const [p, sig] = tok.split('.'); if (!p || !sig) return null;
  const want = crypto.createHmac('sha256', secret).update(p).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const s = JSON.parse(Buffer.from(p, 'base64url').toString()); return s.exp > Date.now() ? s : null; } catch { return null; }
}
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const s = session(req.cookies.get('al_session')?.value);
  if (!s) {
    if (process.env.PUBLIC_REVIEW === '1' && req.nextUrl.searchParams.get('rv') !== '1') {
      const to = new URL('/review', req.url); to.searchParams.set('next', pathname); to.searchParams.set('from', 'gate'); return NextResponse.redirect(to);
    }
    return NextResponse.redirect(new URL('/login', req.url));
  }
  const role = s.role as AccessRole;
  if (role === 'viewer' && process.env.PUBLIC_REVIEW !== '1') return NextResponse.redirect(new URL('/login', req.url));
  if (!rolesFor(pathname, process.env.PUBLIC_REVIEW === '1').includes(role)) return NextResponse.redirect(new URL(homeFor(role), req.url));
  return NextResponse.next();
}
export const config = { matcher: ['/ops/:path*', '/owner', '/family'] };
