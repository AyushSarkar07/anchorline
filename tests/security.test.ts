import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AlpacaBroker, PAPER_TRADING_URL } from '@/adapters/alpaca';
import { encode, decode, verifyCode } from '@/lib/auth';
import { ensureFamilies, familyView, validateAllocations } from '@/lib/families';
import { makeEnv } from './helpers';
import { seedDemo, clearDemo } from '@/demo/seed';
import { portfolioSummary } from '@/lib/metrics';
import { FIXED_RULES } from '@/lib/policy';

const account = (over: any = {}) => ({ account_number: 'PA3XYZ', status: 'ACTIVE', currency: 'USD', equity: '100000', cash: '100000', buying_power: '100000', trading_blocked: false, ...over });
const mockFetch = (handler: (url: string, init?: RequestInit) => any) => vi.fn(async (url: string, init?: RequestInit) => { const body = handler(String(url), init); return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch;

describe('paper-only enforcement', () => {
  it('only ever talks to the paper endpoint and verifies a PA-prefixed ACTIVE account', async () => {
    const calls: string[] = []; const f = mockFetch(u => { calls.push(u); return account(); });
    const b = new AlpacaBroker('k', 's', f); const a = await b.getAccount();
    expect(a.verified_paper).toBe(true); expect(calls[0].startsWith(PAPER_TRADING_URL)).toBe(true); expect(PAPER_TRADING_URL).toBe('https://paper-api.alpaca.markets');
  });
  it('fails closed: a non-paper looking account is unverified and submitOrder refuses', async () => {
    const f = mockFetch(() => account({ account_number: '123456789' })); const b = new AlpacaBroker('k', 's', f);
    expect((await b.getAccount()).verified_paper).toBe(false);
    await expect(b.submitOrder({ symbol: 'AAPL', qty: 1, side: 'buy', client_order_id: 'x' })).rejects.toThrow(/not verified as paper/);
    expect((f as any).mock.calls.every((c: any[]) => !String(c[1]?.method ?? 'GET').includes('POST'))).toBe(true);
  });
  it('an inactive account is not verified', async () => { expect((await new AlpacaBroker('k', 's', mockFetch(() => account({ status: 'ACCOUNT_UPDATED' }))).getAccount()).verified_paper).toBe(false); });
  it('requires a key pair and the source tree contains no live trading endpoint', () => {
    expect(() => new AlpacaBroker('', '')).toThrow();
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const offenders = walk(path.join(process.cwd(), 'src')).filter(f => /\.(ts|tsx)$/.test(f)).filter(f => /https:\/\/api\.alpaca\.markets/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('no secret-looking literals are committed in source', () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(path.join(process.cwd(), 'src'))) expect(fs.readFileSync(f, 'utf8')).not.toMatch(/sk-ant-[A-Za-z0-9]{20,}|\bPK[A-Z0-9]{18}\b/);
  });
});

describe('session handling & access codes', () => {
  const old = { ...process.env };
  beforeEach(() => { process.env.SESSION_SECRET = 'unit-test-secret-0123456789'; process.env.KARTHIK_CODE = 'k-code'; process.env.ANAND_CODE = 'a-code'; process.env.FAMILY_CODES = 'fam-01:f1,fam-02:f2'; delete process.env.DEMO_ACCESS; });
  afterEach(() => { process.env = { ...old }; });
  it('accepts only the right code for each role and binds a family to its own id', () => {
    expect(verifyCode('karthik', 'k-code')?.role).toBe('karthik'); expect(verifyCode('karthik', 'a-code')).toBeNull(); expect(verifyCode('anand', 'k-code')).toBeNull();
    expect(verifyCode('family', 'f1', 'fam-01')?.family).toBe('fam-01'); expect(verifyCode('family', 'f1', 'fam-02')).toBeNull(); expect(verifyCode('family', 'f2', 'fam-02')?.family).toBe('fam-02');
  });
  it('demo codes work only when DEMO_ACCESS=1 and are demo-only', () => {
    expect(verifyCode('karthik', 'demo-karthik')).toBeNull(); process.env.DEMO_ACCESS = '1'; const s = verifyCode('karthik', 'demo-karthik'); expect(s?.demoOnly).toBe(true);
  });
  it('rejects tampered or expired tokens and everything when no secret is configured', () => {
    const s = verifyCode('karthik', 'k-code')!; const tok = encode(s);
    expect(decode(tok)?.role).toBe('karthik'); expect(decode(tok.replace(/.$/, c => (c === 'a' ? 'b' : 'a')))).toBeNull();
    const forged = Buffer.from(JSON.stringify({ ...s, role: 'karthik', family: 'x', exp: Date.now() + 1e6 })).toString('base64url') + '.AAAA'; expect(decode(forged)).toBeNull();
    expect(decode(encode({ ...s, exp: Date.now() - 1 }))).toBeNull();
    delete process.env.SESSION_SECRET; expect(verifyCode('karthik', 'k-code')).toBeNull(); expect(decode(tok)).toBeNull();
  });
});

describe('family allocations & reconciliation', () => {
  it('14 families, equal placeholder shares flagged as placeholder; total must equal 100%', async () => {
    const e = await makeEnv(); await ensureFamilies(e.ctx.db);
    expect((await e.ctx.db.one<any>('SELECT count(*)::int n FROM families')).n).toBe(14);
    const v = await validateAllocations(e.ctx.db); expect(v.ok).toBe(true); expect(v.placeholder).toBe(true); expect(v.message).toMatch(/PLACEHOLDER/);
    await e.ctx.db.query(`UPDATE families SET allocation_pct = allocation_pct + 1 WHERE id='fam-01'`); expect((await validateAllocations(e.ctx.db)).ok).toBe(false);
  });
  it('family views sum to the overall portfolio and each family sees only its own share', async () => {
    const e = await makeEnv(); await seedDemo(e.ctx.db);
    const pf = await portfolioSummary(e.ctx.db, 'demo');
    const ids = (await e.ctx.db.query<any>('SELECT id FROM families ORDER BY id')).map((r: any) => r.id);
    const views = await Promise.all(ids.map((id: string) => familyView(e.ctx.db, 'demo', id, FIXED_RULES.STARTING_CAPITAL)));
    const sum = (f: (v: any) => number) => views.reduce((s, v) => s + f(v!), 0);
    expect(sum(v => v.current_value)).toBeCloseTo(pf.equity!, 4); expect(sum(v => v.initial_capital)).toBeCloseTo(FIXED_RULES.STARTING_CAPITAL, 4);
    expect(sum(v => v.realised_pnl)).toBeCloseTo(pf.realised_pnl, 4); expect(sum(v => v.unrealised_pnl)).toBeCloseTo(pf.unrealised_pnl!, 4);
    expect(views[0]!.family.id).toBe('fam-01'); expect(views[0]!.current_value).toBeCloseTo(pf.equity! / 14, 4);
    expect(await familyView(e.ctx.db, 'demo', 'fam-99', 1)).toBeNull();
  }, 60000);
});

describe('demo environment is isolated from the live pilot', () => {
  it('demo trades never count toward the 20 live trades and never touch live policy/emails', async () => {
    const e = await makeEnv(); const r = await seedDemo(e.ctx.db); expect(r.closed).toBeGreaterThan(0);
    expect((await portfolioSummary(e.ctx.db, 'live')).completed_trades).toBe(0); expect((await portfolioSummary(e.ctx.db, 'demo')).completed_trades).toBe(r.closed);
    expect((await e.ctx.db.query(`SELECT 1 FROM policy_versions WHERE mode='live'`)).length).toBe(1); // only the default live policy; demo's v2 lives in mode=demo
    expect((await e.ctx.db.query(`SELECT 1 FROM emails_out WHERE mode='live'`)).length).toBe(0);
    expect((await e.ctx.db.query(`SELECT 1 FROM analyses WHERE mode='demo' AND simulated=FALSE`)).length).toBe(0); // every demo analysis is flagged simulated
    await clearDemo(e.ctx.db); expect((await e.ctx.db.query(`SELECT 1 FROM trades`)).length).toBe(0);
  }, 60000);
});
