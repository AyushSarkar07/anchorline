import { describe, it, expect, beforeEach } from 'vitest';
import { makeEnv, news, OPEN } from './helpers';
import { checkEvidenceLink, _clearEvidenceCache } from '@/lib/evidence';
import { checkEntry, exitDue, EXPOSURE_EXIT_PCT, type RiskContext } from '@/lib/risk';
import { DEFAULT_POLICY, getActivePolicy } from '@/lib/policy';
import { TradingCalendar } from '@/lib/calendar';
import { runEmailIngest } from '@/engine/emailcmd';
import { runIngest } from '@/engine/ingest';
import { runAnalysis } from '@/engine/analyze';
import { runDecisions } from '@/engine/decide';
import { runExits } from '@/engine/exits';

const cal = new TradingCalendar(); const NOW = new Date('2026-12-16T15:00:00Z');
const res = (status: number) => (async () => new Response('x', { status })) as unknown as typeof fetch;
beforeEach(() => _clearEvidenceCache());

describe('evidence link check', () => {
  it('accepts pages that open or merely refuse bots, rejects missing pages and network failures', async () => {
    expect((await checkEvidenceLink('https://a.test/1', res(200))).reachable).toBe(true);
    expect((await checkEvidenceLink('https://a.test/2', res(403))).reachable).toBe(true);
    expect((await checkEvidenceLink('https://a.test/3', res(404))).reachable).toBe(false);
    expect((await checkEvidenceLink('https://a.test/4', res(503))).reachable).toBe(false);
    expect((await checkEvidenceLink('https://a.test/5', (async () => { throw new Error('boom'); }) as unknown as typeof fetch)).reachable).toBe(false);
  });
  const ctx = (reachable: boolean | null | undefined): RiskContext => ({ now: NOW, policy: { ...DEFAULT_POLICY }, calendar: cal, account: { verified_paper: true, equity: 1e5, cash: 1e5 }, holdings: [], pending_buy_notional: 0, pending_buy_symbols: [], opened_today: 0,
    price: { value: 200, as_of: new Date(NOW.getTime() - 5000), tradable: true }, max_price_age_seconds: 180, evidence: { event_id: 'E', url: 'https://x.test/a', published_at: NOW, headline: 'h', reachable }, source_trust: 0.7 });
  it('the risk engine blocks a trade whose news page is unreachable or unchecked (fails closed)', () => {
    expect(checkEntry(ctx(true), 'AAPL').approved).toBe(true);
    for (const r of [false, null, undefined]) { const x = checkEntry(ctx(r as any), 'AAPL'); expect(x.approved).toBe(false); expect(x.failed).toContain('news_link_reachable'); }
  });
  it('end to end: a dead source link means no order', async () => {
    const e = await makeEnv(); e.ctx.linkCheck = async () => ({ reachable: false, status: 404, note: 'gone' }); e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199); e.src.items = [news()];
    const p = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); const s = await runDecisions(e.ctx, p.config, p.version);
    expect(s.orders).toBe(0); expect(e.broker.submitCalls).toBe(0); expect((await e.ctx.db.one<any>('SELECT status FROM opportunities')).status).toBe('risk_blocked');
  });
});

describe('exposure drift guard', () => {
  const dl = cal.exitDeadline('2026-12-16');
  it(`sells a winner in full once it passes ${EXPOSURE_EXIT_PCT}% of equity, well before the 10% hard cap`, () => {
    const base = { now: NOW, policy: DEFAULT_POLICY, calendar: cal, deadline_at: dl, entry_price: 100, last_price: 100 };
    expect(exitDue({ ...base, exposure_pct: 9.0 }).due).toBe(false);
    const x = exitDue({ ...base, exposure_pct: 9.8 }); expect(x.due).toBe(true); expect(x.reason).toBe('exposure_cap');
    expect(exitDue({ ...base, exposure_pct: null }).due).toBe(false); // unknown exposure never blocks the normal exit rules
  });
  it('the exit engine closes a position that has drifted above the guard', async () => {
    const e = await makeEnv(); e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199); e.src.items = [news()];
    const p = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); await runDecisions(e.ctx, p.config, p.version);
    e.broker.setPrice('AAPL', 420); // doubles the position: drifts above 9.5% of equity (take-profit disabled below so only the guard can fire)
    const off = { ...p.config, take_profit_pct: 50, stop_loss_pct: 30 }; const eq = (await e.broker.getAccount()).equity; const mv = (await e.broker.getPositions())[0].market_value; expect(mv / eq * 100).toBeGreaterThan(9.5);
    await runExits(e.ctx, { ...off, take_profit_pct: 50 }); const t = await e.ctx.db.one<any>('SELECT status, exit_reason FROM trades'); expect(t.status).toBe('closed'); expect(t.exit_reason).toBe('exposure_cap');
  });
});

describe('e-mail kill switch', () => {
  const mail = (e: any, text: string, from = 'squad_1@pg27.mesaschool.co') => e.mailer.inbox.push({ messageId: `<k-${e.mailer.inbox.length}@x>`, from, subject: 'control', text, date: OPEN });
  it('PAUSE and RESUME work without the LLM, create policy versions and confirm by e-mail', async () => {
    const e = await makeEnv({ withLlm: false }); mail(e, 'PAUSE'); await runEmailIngest(e.ctx);
    let p = await getActivePolicy(e.ctx.db); expect(p.version).toBe(2); expect(p.config.trading_enabled).toBe(false); expect(e.mailer.sent.at(-1)!.text).toMatch(/PAUSED/);
    mail(e, 'resume.'); await runEmailIngest(e.ctx); p = await getActivePolicy(e.ctx.db); expect(p.version).toBe(3); expect(p.config.trading_enabled).toBe(true);
    mail(e, 'RESUME'); await runEmailIngest(e.ctx); expect((await getActivePolicy(e.ctx.db)).version).toBe(3); expect(e.mailer.sent.at(-1)!.text).toMatch(/already in that state/);
  });
  it('a paused system opens nothing; PAUSE AND CLOSE exits every open position at the next tick', async () => {
    const e = await makeEnv(); e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199); e.src.items = [news()];
    const p0 = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p0.config); await runAnalysis(e.ctx, p0.config); await runDecisions(e.ctx, p0.config, p0.version); expect((await e.ctx.db.one<any>('SELECT status FROM trades')).status).toBe('open');
    mail(e, 'PAUSE AND CLOSE'); await runEmailIngest(e.ctx); const p = await getActivePolicy(e.ctx.db); expect(p.config.trading_enabled).toBe(false); expect(p.config.close_all_positions).toBe(true);
    await runExits(e.ctx, p.config); const t = await e.ctx.db.one<any>('SELECT status, exit_reason FROM trades'); expect(t.status).toBe('closed'); expect(t.exit_reason).toBe('manual_close');
    e.src.items = [news({ externalId: 'z', tickers: ['MSFT'], headline: 'Microsoft wins major contract and raises guidance on record revenue', url: 'https://example.com/m' })]; e.broker.setPrice('MSFT', 400); e.broker.referencePrices.set('MSFT', 399);
    await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); const s = await runDecisions(e.ctx, p.config, p.version); expect(s.orders).toBe(0);
  });
  it('the commands are ignored from anyone but the permitted sender', async () => {
    const e = await makeEnv(); mail(e, 'PAUSE AND CLOSE', 'mallory@evil.com'); await runEmailIngest(e.ctx); expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
  });
});

describe('daily LLM call cap', () => {
  it('stops analysing once the cap is reached and says so', async () => {
    process.env.MAX_LLM_CALLS_PER_DAY = '1';
    try {
      const e = await makeEnv(); e.src.items = [news({ externalId: 'a' }), news({ externalId: 'b', headline: 'Microsoft wins major contract and raises guidance on record revenue', tickers: ['MSFT'], url: 'https://example.com/b' })];
      const p = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p.config); const r1 = await runAnalysis(e.ctx, p.config); expect(r1.analysed).toBe(1); const r2 = await runAnalysis(e.ctx, p.config); expect(r2.analysed).toBe(0);
      expect((await e.ctx.db.query(`SELECT 1 FROM system_errors WHERE component='llm.cap'`)).length).toBe(1);
    } finally { delete process.env.MAX_LLM_CALLS_PER_DAY; }
  });
});
