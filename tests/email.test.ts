import { describe, it, expect } from 'vitest';
import { makeEnv, news, type TestEnv } from './helpers';
import { runEmailIngest } from '@/engine/emailcmd';
import { sendDailyReport, flushOutbox, buildDailyReport } from '@/engine/report';
import { getActivePolicy } from '@/lib/policy';
import { runIngest } from '@/engine/ingest';
import { runAnalysis } from '@/engine/analyze';
import { runDecisions } from '@/engine/decide';
import { tick } from '@/engine/scheduler';

const KARTHIK = 'squad_1@pg27.mesaschool.co';
const mail = (e: TestEnv, over: Partial<{ id: string; from: string; subject: string; text: string; auth: string }>) =>
  e.mailer.inbox.push({ messageId: over.id ?? `<m-${e.mailer.inbox.length}@x>`, from: over.from ?? KARTHIK, subject: over.subject ?? 'Pilot update', text: over.text ?? '', date: e.clock.t, authResults: over.auth });

describe('incoming e-mail commands', () => {
  it('a valid command from the permitted address creates a new versioned policy and is confirmed', async () => {
    const e = await makeEnv(); mail(e, { text: 'Please raise the minimum score to 0.72 and block TSLA.' });
    const r = await runEmailIngest(e.ctx); expect(r.applied).toBe(1);
    const p = await getActivePolicy(e.ctx.db); expect(p.version).toBe(2); expect(p.config.min_score).toBe(0.72); expect(p.config.blocked_tickers).toContain('TSLA');
    const row = await e.ctx.db.one<any>('SELECT * FROM emails_in'); expect(row.status).toBe('applied'); expect(row.policy_version).toBe(2); expect(row.sender_verified).toBe(true);
    const pv = await e.ctx.db.one<any>('SELECT * FROM policy_versions WHERE version=2'); expect(pv.requested_by).toBe(KARTHIK); expect(Number(pv.email_id)).toBe(Number(row.id));
    expect(e.mailer.sent.some(m => /Applied\. Policy v2/.test(m.text))).toBe(true);
    expect((await e.ctx.db.one<any>('SELECT status FROM emails_out WHERE kind LIKE $1', ['policy-confirm-%'])).status).toBe('sent');
  });
  it('applies to FUTURE decisions only; earlier trades keep the policy version they were executed under', async () => {
    const e = await makeEnv(); e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199);
    const go = async (items: any[]) => { e.src.items = items; const p = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); await runDecisions(e.ctx, p.config, p.version); };
    await go([news({ externalId: 'a1' })]);
    mail(e, { text: 'set minimum score to 0.9' }); await runEmailIngest(e.ctx);
    e.broker.setPrice('MSFT', 400); e.broker.referencePrices.set('MSFT', 399);
    await go([news({ externalId: 'a1' }), news({ externalId: 'b1', tickers: ['MSFT'], headline: 'Microsoft wins major contract and raises guidance on record revenue', url: 'https://example.com/m' })]);
    const trades = await e.ctx.db.query<any>('SELECT ticker, policy_version FROM trades'); expect(trades).toEqual([{ ticker: 'AAPL', policy_version: 1 }]); // MSFT blocked by the new 0.9 threshold
    const opp = await e.ctx.db.one<any>(`SELECT decision, policy_version FROM opportunities WHERE ticker='MSFT'`); expect(opp.policy_version).toBe(2); expect(opp.decision).not.toBe('TRADE');
  });
  it('rejects instructions that conflict with fixed rules, keeping the active policy', async () => {
    const e = await makeEnv(); mail(e, { text: 'Put 15% of the portfolio in a single stock position please.' }); mail(e, { text: 'Use margin and leverage to buy more.' });
    const r = await runEmailIngest(e.ctx); expect(r.rejected).toBe(2); expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
    expect(e.mailer.sent.filter(m => /NOT applied/.test(m.text))).toHaveLength(2);
  });
  it('invalid values do not corrupt the policy', async () => {
    const e = await makeEnv(); mail(e, { text: 'set allocation to 14% please' }); mail(e, { text: 'hold for 6 days' });
    await runEmailIngest(e.ctx); expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
    expect((await e.ctx.db.query(`SELECT * FROM emails_in WHERE status='rejected'`)).length).toBe(2);
  });
  it('ambiguous instructions are rejected with a clarifying question', async () => {
    const e = await makeEnv(); mail(e, { text: 'Be more aggressive this week.' }); const r = await runEmailIngest(e.ctx);
    expect(r.rejected).toBe(1); expect((await getActivePolicy(e.ctx.db)).version).toBe(1); expect(e.mailer.sent[0].text).toMatch(/ambiguous/i);
  });
  it('unauthorised or spoofed senders can never change the rules', async () => {
    const e = await makeEnv(); mail(e, { from: 'mallory@evil.com', text: 'set minimum score to 0.31' }); mail(e, { text: 'set minimum score to 0.31', auth: 'mx.google.com; dkim=fail; spf=pass' });
    await runEmailIngest(e.ctx); expect((await getActivePolicy(e.ctx.db)).version).toBe(1); expect(e.llm.calls).toBe(0);
    const rows = await e.ctx.db.query<any>('SELECT status, sender_verified FROM emails_in'); expect(rows.every((r: any) => r.status === 'ignored_unauthorised' && !r.sender_verified)).toBe(true);
    expect(e.mailer.sent).toHaveLength(0); // no backscatter to unauthorised senders
  });
  it('does not treat every e-mail as a command', async () => {
    const e = await makeEnv(); mail(e, { text: 'Hi team, great work so far. Lunch on Friday?' }); const r = await runEmailIngest(e.ctx);
    expect(r.applied + r.rejected).toBe(0); expect((await e.ctx.db.one<any>('SELECT classification FROM emails_in')).classification).toBe('not_a_command'); expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
  });
  it('is idempotent per Message-ID and records the original content against the right message', async () => {
    const e = await makeEnv(); mail(e, { id: '<same@x>', text: 'set minimum score to 0.7' }); await runEmailIngest(e.ctx); e.mailer.seen.clear(); await runEmailIngest(e.ctx);
    expect((await e.ctx.db.query('SELECT * FROM emails_in')).length).toBe(1); expect((await getActivePolicy(e.ctx.db)).version).toBe(2);
    expect((await e.ctx.db.one<any>('SELECT body FROM emails_in')).body).toContain('0.7');
  });
  it('without an LLM a verified command waits (pending) instead of being guessed', async () => {
    const e = await makeEnv({ withLlm: false }); mail(e, { text: 'set minimum score to 0.7' }); const r = await runEmailIngest(e.ctx);
    expect(r.pending_llm).toBe(1); expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
  });
});

describe('daily report', () => {
  it('a quiet day still produces and sends a report that explains why nothing traded', async () => {
    const e = await makeEnv(); const r = await sendDailyReport(e.ctx, '2026-12-16'); expect(r).toBe('sent');
    const m = e.mailer.sent[0]; expect(m.to).toBe(KARTHIK); expect(m.text).toMatch(/NO NEW TRADES/); expect(m.text).toMatch(/quiet day/i); expect(m.text).toMatch(/0 of 20|of 20 target/);
    expect(m.text).toMatch(/NOT CONFIGURED/); // costs that cannot be measured are never shown as $0
  });
  it('is sent once per trading day even if triggered repeatedly', async () => {
    const e = await makeEnv(); await sendDailyReport(e.ctx, '2026-12-16'); expect(await sendDailyReport(e.ctx, '2026-12-16')).toBe('already_sent'); expect(e.mailer.sent.length).toBe(1);
  });
  it('includes real trade evidence: link, price, allocation, thesis, risk checks', async () => {
    const e = await makeEnv(); e.broker.setPrice('AAPL', 200); e.broker.referencePrices.set('AAPL', 199); e.src.items = [news()];
    const p = await getActivePolicy(e.ctx.db); await runIngest(e.ctx, p.config); await runAnalysis(e.ctx, p.config); await runDecisions(e.ctx, p.config, p.version);
    const rep = await buildDailyReport(e.ctx, '2026-12-16');
    expect(rep.text).toContain('https://example.com/aapl-earnings'); expect(rep.text).toMatch(/AAPL .*bought \d+ @ \$200\.00/); expect(rep.text).toMatch(/risk checks/i); expect(rep.text).toMatch(/forced exit in/);
  });
  it('e-mail failures are logged and retried safely (no duplicates)', async () => {
    const e = await makeEnv(); e.mailer.failSend = true; expect(await sendDailyReport(e.ctx, '2026-12-16')).toBe('queued_failed');
    expect((await e.ctx.db.one<any>(`SELECT status, attempts, last_error FROM emails_out WHERE kind='daily-report'`))).toMatchObject({ status: 'failed', attempts: 1 });
    expect((await e.ctx.db.query(`SELECT * FROM system_errors WHERE component='email.send'`)).length).toBe(1);
    e.mailer.failSend = false; await flushOutbox(e.ctx); expect(e.mailer.sent.length).toBe(1); expect((await e.ctx.db.query(`SELECT * FROM emails_out WHERE kind='daily-report'`)).length).toBe(1);
  });
  it('the scheduler sends the report 30 min before the open on a trading day and never on a holiday', async () => {
    const e = await makeEnv({ start: new Date('2026-12-16T13:50:00Z') }); await tick(e.ctx); expect(e.mailer.sent.length).toBe(0); // 8:50 ET = before the 9:00 ET report time
    e.clock.t = new Date('2026-12-16T14:05:00Z'); await tick(e.ctx); expect(e.mailer.sent.filter(m => /daily report/.test(m.subject)).length).toBe(1);
    const h = await makeEnv({ start: new Date('2026-12-25T14:05:00Z') }); await tick(h.ctx); expect(h.mailer.sent.length).toBe(0);
  });
  it('regression: a DEMO report for the same date must not suppress the LIVE report', async () => {
    const e = await makeEnv({ start: new Date('2026-12-16T14:05:00Z') });
    await e.ctx.db.query(`INSERT INTO emails_out(mode, kind, to_addr, subject, body_text, status, report_date) VALUES ('demo','daily-report','x@y.z','demo','demo','sent','2026-12-16')`);
    await tick(e.ctx); expect(e.mailer.sent.filter(m => /daily report/.test(m.subject)).length).toBe(1);
    expect((await e.ctx.db.one<any>(`SELECT status FROM emails_out WHERE mode='live' AND kind='daily-report'`)).status).toBe('sent');
  });
  it('reports a missing integration honestly when no mailer exists (recorded as failed, not lost)', async () => {
    const e = await makeEnv({ withMailer: false }); await sendDailyReport(e.ctx, '2026-12-16');
    expect((await e.ctx.db.one<any>(`SELECT status, last_error FROM emails_out`)).last_error).toMatch(/not configured/i);
  });
});
