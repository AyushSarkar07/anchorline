import { describe, it, expect } from 'vitest';
import { makeEnv, type TestEnv } from './helpers';
import { FAMILY_IDS, saveRealAllocations, validateAllocations, verifyAllocation, familyView, getVerification, type Actor, type AllocationRowInput } from '@/lib/families';
import { runEmailIngest } from '@/engine/emailcmd';

const KARTHIK: Actor = { user: 'karthik', role: 'karthik', demoOnly: false, mode: 'live' };
const real = (): AllocationRowInput[] => FAMILY_IDS.map((id, i) => ({ id, name: `Family ${id.slice(4)}`, pct: i < 8 ? '7.1429' : '7.1428' }));
const mail = (e: TestEnv, text: string) => e.mailer.inbox.push({ messageId: `<v${e.mailer.inbox.length}@x>`, from: 'squad_1@pg27.mesaschool.co', subject: 'Allocation', text, date: e.clock.t } as any);

describe('allocation verification', () => {
  it('illustrative placeholders cannot be verified', async () => {
    const e = await makeEnv(); const r = await verifyAllocation(e.ctx.db, { by: 'op', method: 'operator_statement', note: 'Supplied by the family office.' });
    expect(r.ok).toBe(false); expect(!r.ok && r.errors.join(' ')).toMatch(/placeholder/);
  });
  it('a saved allocation is "recorded" until someone confirms it, then it is verified with who, how and on what basis', async () => {
    const e = await makeEnv(); const db = e.ctx.db; expect((await saveRealAllocations(db, KARTHIK, real())).ok).toBe(true);
    let st = await validateAllocations(db); expect(st.verified).toBeNull(); expect(st.message).toMatch(/awaiting confirmation/);
    const r = await verifyAllocation(db, { by: 'Ayush Sarkar (operator)', method: 'operator_statement', note: 'Supplied and stated as real by the operator.' });
    expect(r.ok).toBe(true); st = await validateAllocations(db);
    expect(st.verified?.by).toBe('Ayush Sarkar (operator)'); expect(st.message).toMatch(/Verified allocations \(version 1\)/);
    const v = await familyView(db, 'live', 'fam-03', 100000); expect(v!.family.verification?.method).toBe('operator_statement');
    expect((await db.query('SELECT 1 FROM audit_events WHERE action=$1', ['families.allocation_verified'])).length).toBe(1);
  });
  it('confirming twice changes nothing, and a basis is required', async () => {
    const e = await makeEnv(); const db = e.ctx.db; await saveRealAllocations(db, KARTHIK, real());
    const bad = await verifyAllocation(db, { by: 'op', method: 'operator_statement', note: 'ok' }); expect(bad.ok).toBe(false); expect(!bad.ok && bad.errors.join(' ')).toMatch(/where the figures came from/);
    await verifyAllocation(db, { by: 'op', method: 'operator_statement', note: 'Supplied by the family office.' }); await verifyAllocation(db, { by: 'someone else', method: 'operator_statement', note: 'A second confirmation attempt.' });
    expect((await db.query('SELECT * FROM family_allocation_verifications')).length).toBe(1); expect((await getVerification(db, 1))!.by).toBe('op');
  });
  it('any later change makes a new version that is NOT verified until it is confirmed again', async () => {
    const e = await makeEnv(); const db = e.ctx.db; await saveRealAllocations(db, KARTHIK, real());
    await verifyAllocation(db, { by: 'op', method: 'operator_statement', note: 'Supplied by the family office.' });
    const changed = real(); changed[0].pct = '7.1430'; changed[13].pct = '7.1427'; expect((await saveRealAllocations(db, KARTHIK, changed)).ok).toBe(true);
    const st = await validateAllocations(db); expect(st.version).toBe(2); expect(st.verified).toBeNull(); expect(await getVerification(db, 1)).not.toBeNull(); expect(await getVerification(db, 2)).toBeNull();
  });
  it('a signed-in person who is not Karthik cannot confirm', async () => {
    const e = await makeEnv(); const db = e.ctx.db; await saveRealAllocations(db, KARTHIK, real());
    const r = await verifyAllocation(db, { by: 'anand', method: 'karthik_signoff', note: 'Looks right to me, honestly.' }, { ...KARTHIK, role: 'anand' });
    expect(r.ok).toBe(false); expect((await validateAllocations(db)).verified).toBeNull();
  });
  it('the authorised address can confirm by e-mail, and the reply says so', async () => {
    const e = await makeEnv(); await saveRealAllocations(e.ctx.db, KARTHIK, real()); mail(e, 'CONFIRM ALLOCATION\n\n> quoted history');
    await runEmailIngest(e.ctx); const st = await validateAllocations(e.ctx.db);
    expect(st.verified?.method).toBe('email_confirmation'); expect(st.verified?.by).toBe('squad_1@pg27.mesaschool.co');
    expect(e.mailer.sent.some(m => /now marked VERIFIED/.test(m.text))).toBe(true);
  });
  it('an e-mail confirmation of placeholders is refused with the reason', async () => {
    const e = await makeEnv(); mail(e, 'CONFIRM ALLOCATION'); await runEmailIngest(e.ctx);
    expect((await validateAllocations(e.ctx.db)).verified).toBeNull(); expect(e.mailer.sent.some(m => /NOT confirmed/.test(m.text) && /placeholder/.test(m.text))).toBe(true);
  });
});
