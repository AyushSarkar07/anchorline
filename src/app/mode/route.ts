import { NextResponse } from 'next/server';
import { getSession, demoEnabled } from '@/lib/auth';
export async function GET(req: Request) {
  const u = new URL(req.url); const set = u.searchParams.get('set') === 'demo' && demoEnabled() ? 'demo' : 'live'; const next = u.searchParams.get('next') || '/';
  const session = await getSession();
  const res = NextResponse.redirect(new URL(next.startsWith('/') ? next : '/', req.url));
  if (session && !(session.demoOnly && set === 'live')) res.cookies.set('al_mode', set, { httpOnly: true, sameSite: 'lax', path: '/' });
  return res;
}
