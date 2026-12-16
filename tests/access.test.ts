import { describe, it, expect } from 'vitest';
import { rolesFor, homeFor } from '@/lib/access';

describe('access table', () => {
  it('without PUBLIC_REVIEW nobody but the named roles gets in; the viewer is never listed', () => {
    for (const p of ['/ops', '/ops/ledger', '/ops/ledger/OPP-1', '/owner', '/family', '/ops/emails', '/ops/families']) expect(rolesFor(p, false)).not.toContain('viewer');
    expect(rolesFor('/ops', false)).toEqual(['karthik', 'auditor']); expect(rolesFor('/owner', false)).toEqual(['karthik', 'anand', 'auditor']); expect(rolesFor('/family', false)).toEqual(['family', 'auditor']);
  });
  it('with PUBLIC_REVIEW the viewer reads overview, ledger, portfolio, sources, risk, costs, owner and the sample family', () => {
    for (const p of ['/ops', '/ops/ledger', '/ops/ledger/OPP-1', '/ops/portfolio', '/ops/sources', '/ops/risk', '/ops/costs', '/owner', '/family']) expect(rolesFor(p, true), p).toContain('viewer');
  });
  it('the viewer can never open e-mail contents, the audit trail or the allocation editor', () => {
    for (const p of ['/ops/emails', '/ops/activity']) expect(rolesFor(p, true), p).not.toContain('viewer');
    for (const p of ['/ops/families', '/ops/families/x']) expect(rolesFor(p, true), p).toEqual(['karthik']);
  });
  it('the auditor (assessor code) reads everything including e-mails and the audit trail, but never the allocation editor', () => {
    for (const p of ['/ops', '/ops/ledger', '/ops/emails', '/ops/activity', '/owner', '/family']) { expect(rolesFor(p, false), p).toContain('auditor'); expect(rolesFor(p, true), p).toContain('auditor'); }
    expect(rolesFor('/ops/families', false)).not.toContain('auditor'); expect(rolesFor('/ops/families', true)).not.toContain('auditor');
    expect(homeFor('auditor')).toBe('/ops');
  });
  it('Mr Anand and families stay out of the operations pages; family pages are for families only', () => {
    expect(rolesFor('/ops', true)).not.toContain('anand'); expect(rolesFor('/ops', true)).not.toContain('family'); expect(rolesFor('/family', true)).not.toContain('anand');
    expect(homeFor('viewer')).toBe('/ops'); expect(homeFor('anand')).toBe('/owner'); expect(homeFor('family')).toBe('/family');
  });
  it('unknown paths are not governed here', () => { expect(rolesFor('/verify', true)).toEqual([]); });
});

import { safeNext } from '@/lib/access';
describe('review deep links', () => {
  it('only the listed dashboard pages are allowed; anything else falls back to the overview', () => {
    expect(safeNext('/ops/ledger')).toBe('/ops/ledger'); expect(safeNext('/owner')).toBe('/owner');
    for (const bad of ['https://evil.example', '//evil.example', '/ops/emails', '/ops/families', '/api/cron/tick', '../etc', '', null, undefined]) expect(safeNext(bad as any), String(bad)).toBe('/ops');
  });
});
