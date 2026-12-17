import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { GET as review } from '@/app/review/route';
import { GET as logout } from '@/app/logout/route';
import { encode } from '@/lib/auth';

beforeAll(() => { process.env.SESSION_SECRET = 'y'.repeat(32); });
afterEach(() => { delete process.env.PUBLIC_REVIEW; });
const at = (path: string, cookie?: string) => new NextRequest(`https://x.test${path}`, { headers: cookie ? { cookie } : {} });
const loc = (r: Response) => r.headers.get('location');

describe('signed-out visitors never see the sign-in form by accident', () => {
  it('a dashboard page without a session opens the read-only dashboard, keeping the page they asked for', () => {
    process.env.PUBLIC_REVIEW = '1';
    expect(loc(proxy(at('/ops/ledger')))).toBe('https://x.test/review?next=%2Fops%2Fledger&from=gate');
    expect(loc(proxy(at('/owner')))).toBe('https://x.test/review?next=%2Fowner&from=gate');
  });
  it('/review sends them on with a marker, so a browser that refuses cookies falls back to /login instead of looping', async () => {
    process.env.PUBLIC_REVIEW = '1';
    expect(loc(await review(at('/review?next=%2Fops%2Fledger&from=gate')))).toBe('https://x.test/ops/ledger?rv=1');
    expect(loc(proxy(at('/ops/ledger?rv=1')))).toBe('https://x.test/login'); // still no session after the round trip
  });
  it('a normal /review visit is unchanged and carries no marker', async () => {
    process.env.PUBLIC_REVIEW = '1'; expect(loc(await review(at('/review?next=%2Fops%2Fcosts')))).toBe('https://x.test/ops/costs');
  });
  it('with the reviewer view switched off, the sign-in form is still the fallback', () => {
    expect(loc(proxy(at('/ops')))).toBe('https://x.test/login');
  });
  it('Exit goes to the home page and clears the session', async () => {
    const r = await logout(at('/logout')); expect(loc(r)).toBe('https://x.test/'); expect(r.headers.get('set-cookie')).toMatch(/al_session=;/);
  });
  it('a signed-in assessor is not redirected anywhere by the gate', () => {
    process.env.PUBLIC_REVIEW = '1'; const tok = encode({ role: 'auditor', demoOnly: false, exp: Date.now() + 3600_000 } as any);
    expect(proxy(at('/ops/emails', `al_session=${tok}`)).headers.get('location')).toBeNull();
  });
});
