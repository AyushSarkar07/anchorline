import { NextResponse } from 'next/server';
import { encode, decode, publicReviewEnabled, authConfig, homeFor } from '@/lib/auth';
import { safeNext, rolesFor } from '@/lib/access';

/** Starts a read-only reviewer session (no login). Exists only while PUBLIC_REVIEW=1. A real signed-in session is never replaced. */
export async function GET(req: Request) {
  if (!publicReviewEnabled() || !authConfig().hasSecret) return NextResponse.redirect(new URL('/login', req.url));
  const next = safeNext(new URL(req.url).searchParams.get('next'));
  const tok = /(?:^|;\s*)al_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1];
  const existing = decode(tok);
  if (existing && existing.role !== 'viewer') {
    // Already signed in as Karthik, the assessor, Mr Anand or a family: keep that session and go where its role may go.
    const allowed = rolesFor(next, true).includes(existing.role as never);
    return NextResponse.redirect(new URL(allowed ? next : homeFor(existing.role), req.url));
  }
  const target = new URL(next, req.url); if (new URL(req.url).searchParams.get('from') === 'gate') target.searchParams.set('rv', '1');
  const res = NextResponse.redirect(target);
  res.cookies.set('al_session', encode({ role: 'viewer', demoOnly: false, exp: Date.now() + 12 * 3600_000 }), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 12 * 3600 });
  return res;
}
