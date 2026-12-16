import { describe, it, expect } from 'vitest';
import { makeEnv } from './helpers';
import { seedDemo } from '@/demo/seed';
import {
  FAMILY_IDS, FAMILY_COUNT, ILLUSTRATIVE_SHARE, sumFrac, isWhole, frac, parsePercentUnits, validateAllocationInput, canEditAllocations,
  getFamilies, validateAllocations, saveRealAllocations, resetToIllustrative, applyAllocations, allocationHistory, familyViewForSession, familyView, reconcileFamilies, pctDisplay,
  type Actor, type AllocationRowInput,
} from '@/lib/families';

const KARTHIK: Actor = { user: 'karthik', role: 'karthik', demoOnly: false, mode: 'live' };
const equalRows = (): AllocationRowInput[] => FAMILY_IDS.map(id => ({ id, name: `Family ${id.slice(4)}`, pct: '' }));
/** A valid real split: 13 distinct values plus the exact remainder (total exactly 100.0000). */
const realRows = (): AllocationRowInput[] => {
  const v = [12.5, 10, 9.25, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4]; const used = v.reduce((a, b) => a + Math.round(b * 1e4), 0);
  const rest = (1_000_000 - used) / 1e4; return FAMILY_IDS.map((id, i) => ({ id, name: i === 2 ? 'Mehta Family' : `Family ${id.slice(4)}`, pct: i < 13 ? v[i].toFixed(4) : rest.toFixed(4) }));
};

describe('family allocations: storage and exactness', () => {
  it('has exactly 14 family records, fam-01 to fam-14, named Family 01 to Family 14', async () => {
    const e = await makeEnv(); const f = await getFamilies(e.ctx.db);
    expect(f).toHaveLength(14); expect(f.map(x => x.id)).toEqual(FAMILY_IDS); expect(f[0].name).toBe('Family 01'); expect(f[13].name).toBe('Family 14');
  });
  it('equal illustrative allocations are exactly 1/14 each and total exactly 100% (rounded 7.1429% x14 would be 100.0006%)', async () => {
    const e = await makeEnv(); const f = await getFamilies(e.ctx.db);
    expect(f.every(x => x.placeholder)).toBe(true); expect(f.every(x => x.share.num === 1n && x.share.den === 14n)).toBe(true);
    expect(isWhole(sumFrac(f.map(x => x.share)))).toBe(true);
    expect(pctDisplay(ILLUSTRATIVE_SHARE, 4)).toBe('7.1429'); expect(7.1429 * 14).toBeCloseTo(100.0006, 4); // why rounded storage would be wrong
    const st = await validateAllocations(e.ctx.db); expect(st.ok).toBe(true); expect(st.placeholder).toBe(true); expect(st.message).toMatch(/ILLUSTRATIVE/);
  });
  it('four-decimal real allocations parse and validate exactly', () => {
    expect(parsePercentUnits('7.1429')).toBe(71429n); expect(parsePercentUnits('100')).toBe(1_000_000n); expect(parsePercentUnits('0.0001')).toBe(1n);
    const v = validateAllocationInput(realRows()); expect(v.ok).toBe(true); if (v.ok) expect(v.total).toBe(1_000_000n);
  });
});

describe('family allocations: validation rejects bad input', () => {
  it('rejects totals other than exactly 100.0000%', () => {
    const r = realRows(); r[0].pct = '12.5001'; const v = validateAllocationInput(r); expect(v.ok).toBe(false); if (!v.ok) expect(v.errors.join(' ')).toMatch(/not exactly 100\.0000%/);
    const rounded = FAMILY_IDS.map(id => ({ id, name: id, pct: '7.1429' })); const v2 = validateAllocationInput(rounded); expect(v2.ok).toBe(false); if (!v2.ok) expect(v2.errors.join(' ')).toMatch(/100\.0006%/);
  });
  it('rejects duplicate family ids', () => { const r = realRows(); r[5].id = 'fam-01'; const v = validateAllocationInput(r); expect(v.ok).toBe(false); if (!v.ok) expect(v.errors.join(' ')).toMatch(/Duplicate family ids: fam-01/); });
  it('rejects missing families and wrong counts', () => {
    const r = realRows().slice(0, 13); const v = validateAllocationInput(r); expect(v.ok).toBe(false); if (!v.ok) expect(v.errors.join(' ')).toMatch(/Missing families: fam-14/);
    const v2 = validateAllocationInput([...realRows(), { id: 'fam-15', name: 'x', pct: '0' }]); expect(v2.ok).toBe(false);
  });
  it('rejects invalid numbers, negatives, >100, too many decimals and blank names', () => {
    for (const bad of ['abc', '-1', '101', '', '1e2', '5.12345', ' ', '1,5', 'Infinity']) { const r = realRows(); r[1].pct = bad; expect(validateAllocationInput(r).ok, bad).toBe(false); }
    const r = realRows(); r[2].name = '   '; expect(validateAllocationInput(r).ok).toBe(false);
  });
});

describe('family allocations: who may edit', () => {
  it('only Karthik on the live pilot may edit; demo sessions, other roles and demo mode may not', async () => {
    expect(canEditAllocations(KARTHIK).ok).toBe(true);
    expect(canEditAllocations({ ...KARTHIK, demoOnly: true }).ok).toBe(false);
    expect(canEditAllocations({ ...KARTHIK, mode: 'demo' }).ok).toBe(false);
    for (const role of ['anand', 'family', 'viewer', '']) expect(canEditAllocations({ ...KARTHIK, role }).ok, role).toBe(false);
    const e = await makeEnv();
    for (const a of [{ ...KARTHIK, demoOnly: true }, { ...KARTHIK, role: 'anand' }, { ...KARTHIK, role: 'family' }]) { const r = await saveRealAllocations(e.ctx.db, a, realRows()); expect(r.ok).toBe(false); }
    const f = await getFamilies(e.ctx.db); expect(f.every(x => x.placeholder && x.share.den === 14n)).toBe(true); // nothing changed
  });
});

describe('family allocations: saving, audit and atomicity', () => {
  it('a valid save stores exact values, flips to verified, bumps the version and writes audit records with before/after', async () => {
    const e = await makeEnv(); const r = await saveRealAllocations(e.ctx.db, KARTHIK, realRows()); expect(r).toEqual({ ok: true, version: 1 });
    const st = await validateAllocations(e.ctx.db); expect(st.placeholder).toBe(false); expect(st.ok).toBe(true); expect(st.version).toBe(1); expect(st.message).toMatch(/Recorded/);
    const f = await getFamilies(e.ctx.db); expect(f[2].name).toBe('Mehta Family'); expect(isWhole(sumFrac(f.map(x => x.share)))).toBe(true);
    const h = await allocationHistory(e.ctx.db); expect(h[0]).toMatchObject({ version: 1, actor: 'karthik', kind: 'save', success: true });
    expect(h[0].before[2]).toMatchObject({ id: 'fam-03', name: 'Family 03', num: '1', den: '14' }); expect(h[0].after[2]).toMatchObject({ id: 'fam-03', name: 'Mehta Family', pct: '9.2500' });
    expect((await e.ctx.db.query(`SELECT * FROM audit_events WHERE action='families.allocations_saved'`)).length).toBe(1);
  });
  it('rejected attempts are logged as failed and change nothing', async () => {
    const e = await makeEnv(); const bad = realRows(); bad[0].pct = '50';
    const r = await saveRealAllocations(e.ctx.db, KARTHIK, bad); expect(r.ok).toBe(false);
    const h = await allocationHistory(e.ctx.db); expect(h[0]).toMatchObject({ kind: 'rejected', success: false }); expect(h[0].error).toMatch(/100\.0000%/);
    expect((await getFamilies(e.ctx.db)).every(x => x.placeholder)).toBe(true);
  });
  it('a failure part-way through the write rolls the whole save back (no partial save)', async () => {
    const e = await makeEnv(); const before = await getFamilies(e.ctx.db);
    const rows = FAMILY_IDS.map((id, i) => ({ id: i === 13 ? 'fam-99' : id, name: `Changed ${id}`, num: 71429n, den: 1_000_000n, placeholder: false }));
    await expect(applyAllocations(e.ctx.db, rows, { actor: 'karthik', role: 'karthik', kind: 'save' })).rejects.toThrow(/fam-99/);
    const after = await getFamilies(e.ctx.db); expect(after).toEqual(before); expect((await allocationHistory(e.ctx.db)).length).toBe(0);
  });
  it('can be reset to the illustrative split, and the reset is audited', async () => {
    const e = await makeEnv(); await saveRealAllocations(e.ctx.db, KARTHIK, realRows()); const r = await resetToIllustrative(e.ctx.db, KARTHIK); expect(r).toEqual({ ok: true, version: 2 });
    const f = await getFamilies(e.ctx.db); expect(f.every(x => x.placeholder && x.share.num === 1n && x.share.den === 14n && /^Family \d\d$/.test(x.name))).toBe(true);
    expect((await allocationHistory(e.ctx.db))[0]).toMatchObject({ kind: 'reset', success: true, version: 2 });
    expect((await resetToIllustrative(e.ctx.db, { ...KARTHIK, demoOnly: true })).ok).toBe(false);
  });
});

describe('family dashboards: isolation and reconciliation', () => {
  it('Family 03 cannot reach Family 04: the view is keyed to the session and contains no other family', async () => {
    const e = await makeEnv(); await seedDemo(e.ctx.db);
    const v = await familyViewForSession(e.ctx.db, 'demo', { role: 'family', family: 'fam-03' }, 100_000);
    expect(v!.family.id).toBe('fam-03'); const json = JSON.stringify(v); expect(json).not.toMatch(/fam-04|Family 04|fam-01|fam-02/);
    expect(await familyViewForSession(e.ctx.db, 'demo', { role: 'karthik', family: 'fam-03' }, 100_000)).toBeNull(); expect(await familyViewForSession(e.ctx.db, 'demo', { role: 'family' }, 100_000)).toBeNull();
    expect(await familyView(e.ctx.db, 'demo', 'fam-99', 100_000)).toBeNull();
  }, 60000);
  it('every family dashboard reconciles with the pooled portfolio, for equal AND unequal real allocations', async () => {
    const e = await makeEnv(); await seedDemo(e.ctx.db);
    const check = async () => {
      const rec = await reconcileFamilies(e.ctx.db, 'demo', 100_000); expect(rec.sharesExact).toBe(true); expect(rec.count).toBe(14); expect(rec.ok).toBe(true);
      for (const l of rec.lines) { expect(l.ok, l.label).toBe(true); expect(Math.abs(l.delta!)).toBeLessThan(1e-6); }
      const views = await Promise.all(FAMILY_IDS.map(id => familyView(e.ctx.db, 'demo', id, 100_000))); const pool = rec.lines;
      expect(views.reduce((s, v) => s + v!.initial_capital, 0)).toBeCloseTo(100_000, 6); expect(views.reduce((s, v) => s + v!.current_value!, 0)).toBeCloseTo(pool[1].pooled!, 6);
      expect(views.reduce((s, v) => s + v!.realised_pnl, 0)).toBeCloseTo(pool[2].pooled!, 6); expect(views.reduce((s, v) => s + v!.unrealised_pnl!, 0)).toBeCloseTo(pool[3].pooled!, 6);
      const { loadPool } = await import('@/lib/families'); const pooled = await loadPool(e.ctx.db, 'demo', 100_000); expect(pooled.positions.length).toBeGreaterThan(0);
      for (const p of pooled.positions) expect(views.reduce((t, v) => t + v!.exposures.find(x => x.symbol === p.symbol)!.value, 0)).toBeCloseTo(p.market_value, 6);
    };
    await check();
    // the same arithmetic with real, unequal allocations (e.g. Family 03 at 9.25%)
    await saveRealAllocations(e.ctx.db, KARTHIK, realRows()); await check();
    const f3 = await familyView(e.ctx.db, 'demo', 'fam-03', 100_000); expect(f3!.initial_capital).toBeCloseTo(9250, 6);
    const pool = (await reconcileFamilies(e.ctx.db, 'demo', 100_000)).lines; expect(f3!.current_value!).toBeCloseTo(pool[1].pooled! * 0.0925, 6);
  }, 90000);
  it('a mis-stated share total is reported, never silently adjusted', async () => {
    const e = await makeEnv(); await e.ctx.db.query(`UPDATE families SET share_num = 2 WHERE id='fam-01'`);
    const rec = await reconcileFamilies(e.ctx.db, 'live', 100_000); expect(rec.sharesExact).toBe(false); expect(rec.ok).toBe(false);
    expect((await getFamilies(e.ctx.db))[0].share).toEqual(frac(2, 14));
  });
});

import { parsePasted } from '@/components/FamilyAllocForm';
describe('paste-from-spreadsheet parser', () => {
  const ids = FAMILY_IDS;
  it('fills rows in order from "name, percent" lines and keeps names with commas', () => {
    const r = parsePasted('Sharma family\t9.5\n"Iyer, Rao"; 6.25%\n', ids);
    expect(r.pcts[0]).toBe('9.5'); expect(r.names[0]).toBe('Sharma family'); expect(r.pcts[1]).toBe('6.25'); expect(r.names[1]).toBe('"Iyer, Rao"'); expect(r.problems.join(' ')).toMatch(/Only 2 of 14/);
  });
  it('honours an explicit family id and rejects an unknown one', () => {
    const r = parsePasted('fam-07, Nair family, 3\nfam-99, X, 1', ids);
    expect(r.pcts[6]).toBe('3'); expect(r.names[6]).toBe('Nair family'); expect(r.problems.join(' ')).toMatch(/unknown family id/);
  });
  it('flags bad percentages and too many lines without filling them', () => {
    const r = parsePasted('A, abc\nB, -4\nC, 101.00001', ids);
    expect(r.pcts.slice(0, 3)).toEqual(['', '', '']); expect(r.problems.filter(p => /not a percentage/.test(p))).toHaveLength(3);
    expect(parsePasted(Array.from({ length: 15 }, (_, i) => `N${i}, 1`).join('\n'), ids).problems.join(' ')).toMatch(/15 lines/);
  });
});
