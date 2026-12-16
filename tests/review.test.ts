import { describe, it, expect, beforeAll } from 'vitest';
import { GET } from '@/app/review/route';
import { encode } from '@/lib/auth';

beforeAll(() => { process.env.PUBLIC_REVIEW = '1'; process.env.SESSION_SECRET = 'x'.repeat(32); });
const req = (url: string, cookie?: string) => new Request(url, { headers: cookie ? { cookie } : {} });
const tok = (role: string, family?: string) => `al_session=${encode({ role, family, demoOnly: false, exp: Date.now() + 3600_000 } as any)}`;

describe('/review', () => {
  it('gives a visitor with no session a read-only viewer session and sends them to the page', async () => {
    const r = await GET(req('https://x.test/review?next=%2Fops%2Fledger')); expect(r.headers.get('location')).toBe('https://x.test/ops/ledger'); expect(r.headers.get('set-cookie')).toMatch(/al_session=/);
  });
  it('never replaces a real signed-in session, so Tutorial links cannot sign the assessor or Karthik out', async () => {
    for (const role of ['auditor', 'karthik']) {
      const r = await GET(req('https://x.test/review?next=%2Fops%2Ffamilies', tok(role))); expect(r.headers.get('set-cookie'), role).toBeNull();
    }
    const a = await GET(req('https://x.test/review?next=%2Fops%2Fledger', tok('auditor'))); expect(a.headers.get('location')).toBe('https://x.test/ops/ledger'); expect(a.headers.get('set-cookie')).toBeNull();
  });
  it('sends a signed-in role to its own home when the page is not one it may open', async () => {
    const r = await GET(req('https://x.test/review?next=%2Fops%2Fledger', tok('family', 'fam-02'))); expect(r.headers.get('location')).toBe('https://x.test/family'); expect(r.headers.get('set-cookie')).toBeNull();
  });
  it('an existing viewer session is simply refreshed, and an unknown next falls back to the overview', async () => {
    const r = await GET(req('https://x.test/review?next=https%3A%2F%2Fevil.example', tok('viewer'))); expect(r.headers.get('location')).toBe('https://x.test/ops'); expect(r.headers.get('set-cookie')).toMatch(/al_session=/);
  });
});
