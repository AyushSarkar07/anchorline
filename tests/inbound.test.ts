import { describe, it, expect } from 'vitest';
import { makeEnv, type TestEnv } from './helpers';
import { runEmailIngest, stripQuoted, verifySender } from '@/engine/emailcmd';
import { getActivePolicy } from '@/lib/policy';

const KARTHIK = 'squad_1@pg27.mesaschool.co';
const mail = (e: TestEnv, over: Partial<{ id: string; from: string; subject: string; text: string; auth: string }>) =>
  e.mailer.inbox.push({ messageId: over.id ?? `<m-${e.mailer.inbox.length}@x>`, from: over.from ?? KARTHIK, subject: over.subject ?? 'Pilot update', text: over.text ?? '', date: e.clock.t, authResults: over.auth } as any);

describe('stripQuoted', () => {
  it('keeps what the person wrote and drops quoted history and signatures', () => {
    expect(stripQuoted('PAUSE\n\nOn Tue, 15 Dec 2026 at 19:30, Anchorline <x@y.com> wrote:\n> daily report\n> equity 100,000')).toBe('PAUSE');
    expect(stripQuoted('keep every position under 5%\n\n> older text\nSent from my iPhone')).toBe('keep every position under 5%');
    expect(stripQuoted('RESUME\n-----Original Message-----\nFrom: a@b.com\nSent: today')).toBe('RESUME');
    expect(stripQuoted('On Tue, 15 Dec 2026 at 19:30, Someone Long Name <someone@example.com>\nwrote:\n> hi')).toBe('');
    expect(stripQuoted('')).toBe('');
  });
});

describe('sender authentication', () => {
  const m = (auth?: string) => ({ messageId: '<a@b>', from: KARTHIK, subject: 's', text: 't', date: new Date(), authResults: auth });
  it('a relayed message that fails SPF but passes DKIM and DMARC is accepted', () => { expect(verifySender(m('mx.google.com; spf=fail smtp.mailfrom=x; dkim=pass header.d=pg27.mesaschool.co; dmarc=pass'), [KARTHIK]).ok).toBe(true); });
  it('a DMARC failure is refused even if SPF passes', () => { expect(verifySender(m('spf=pass; dmarc=fail'), [KARTHIK]).ok).toBe(false); });
  it('nothing vouching for it and a failed check is refused', () => { expect(verifySender(m('spf=softfail; dkim=none'), [KARTHIK]).ok).toBe(false); });
  it('no header at all, and an address in any case, are accepted for the permitted sender', () => { expect(verifySender(m(undefined), [KARTHIK]).ok).toBe(true); expect(verifySender({ ...m(), from: 'Squad_1@PG27.mesaschool.co' }, [KARTHIK]).ok).toBe(true); });
  it('any other sender is refused', () => { expect(verifySender({ ...m(), from: 'someone@else.com' }, [KARTHIK]).ok).toBe(false); });
});

describe('inbound handling that the previous build lost marks on', () => {
  it('a command typed above a quoted copy of our own report still works', async () => {
    const e = await makeEnv(); mail(e, { text: 'PAUSE\n\nOn Tue, 15 Dec 2026 at 19:30, Anchorline Pilot <pilot@example.com> wrote:\n> Daily report: 3 new trades\n> Please resume later' });
    await runEmailIngest(e.ctx); expect((await getActivePolicy(e.ctx.db)).config.trading_enabled).toBe(false);
  });
  it('the command can be in the subject line when the body is empty', async () => {
    const e = await makeEnv(); mail(e, { subject: 'PAUSE', text: '' }); await runEmailIngest(e.ctx);
    expect((await getActivePolicy(e.ctx.db)).config.trading_enabled).toBe(false);
  });
  it('a question that is not a rule change is recorded AND answered from the records, with nothing changed', async () => {
    const e = await makeEnv(); mail(e, { text: 'Hi team, great work so far. How is the portfolio doing?' }); await runEmailIngest(e.ctx);
    expect((await e.ctx.db.one<any>('SELECT classification, status FROM emails_in')).classification).toBe('not_a_command');
    const reply = e.mailer.sent.find(m => /does not ask for a rule change/.test(m.text)); expect(reply).toBeTruthy(); expect(reply!.text).toMatch(/Active policy: v1/); expect(reply!.text).toMatch(/PAUSE/);
    expect((await getActivePolicy(e.ctx.db)).version).toBe(1);
  });
  it('mail from anyone else is recorded as unauthorised and gets no reply', async () => {
    const e = await makeEnv(); mail(e, { from: 'stranger@example.com', text: 'PAUSE' }); await runEmailIngest(e.ctx);
    expect((await getActivePolicy(e.ctx.db)).config.trading_enabled).toBe(true); expect(e.mailer.sent.length).toBe(0);
  });
  it('the mailbox read passes the Message-IDs already stored so they are not downloaded again', async () => {
    const e = await makeEnv(); let seenKnown: Set<string> | undefined; const orig = e.mailer.fetchUnseen.bind(e.mailer); e.mailer.fetchUnseen = async (o: any) => { seenKnown = o?.knownIds; return orig(o); };
    mail(e, { id: '<k1@x>', text: 'set minimum score to 0.7' }); await runEmailIngest(e.ctx); await runEmailIngest(e.ctx);
    expect(seenKnown?.has('<k1@x>')).toBe(true);
  });
});
