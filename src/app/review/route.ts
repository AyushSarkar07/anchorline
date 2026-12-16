import { NextResponse } from 'next/server';
import { encode, publicReviewEnabled, authConfig } from '@/lib/auth';

/** Starts a read-only reviewer session (no login). Exists only while PUBLIC_REVIEW=1. */
export async function GET(req: Request) {
  if (!publicReviewEnabled() || !authConfig().hasSecret) return NextResponse.redirect(new URL('/login', req.url));
  const res = NextResponse.redirect(new URL('/ops', req.url));
  res.cookies.set('al_session', encode({ role: 'viewer', demoOnly: false, exp: Date.now() + 12 * 3600_000 }), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 12 * 3600 });
  return res;
}
