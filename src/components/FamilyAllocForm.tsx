'use client';
import { useState } from 'react';

const RE = /^\d{1,3}(?:\.\d{1,4})?$/;
const units = (s: string): bigint | null => { const t = s.trim(); if (!RE.test(t)) return null; const [i, f = ''] = t.split('.'); const u = BigInt(i) * 10000n + BigInt(f.padEnd(4, '0')); return u > 1_000_000n ? null : u; };

/** 14 rows: id, editable name, editable percentage. Integer arithmetic only, so the running total never shows float noise. */
export function FamilyAllocForm({ rows, action, resetAction, canEdit, illustrative }: {
  rows: { id: string; name: string; pct: string; exact: string; shownPct: string }[]; action: (fd: FormData) => void; resetAction: (fd: FormData) => void; canEdit: boolean; illustrative: boolean;
}) {
  const [vals, setVals] = useState(rows.map(r => (illustrative ? '' : r.pct)));
  const parsed = vals.map(units); const allValid = parsed.every(p => p !== null);
  const total = parsed.reduce<bigint>((s, p) => s + (p ?? 0n), 0n); const exact100 = allValid && total === 1_000_000n;
  const shown = (Number(total) / 10_000).toFixed(4);
  const msg = !canEdit ? 'View only. Only Karthik on the live pilot can change allocations.' : exact100 ? 'Total is exactly 100.0000%. Ready to save.' : !allValid ? 'Every family needs a valid percentage (0 to 100, up to 4 decimals, no negatives).' : `Total is ${shown}%. It must be exactly 100.0000%.`;
  return (
    <>
      <form action={action}>
        <div className="tablewrap" tabIndex={0} role="region" aria-label="Family allocation table, scrollable">
          <table><caption className="sr-only">Family allocations</caption>
            <thead><tr><th scope="col">Family id</th><th scope="col">Display name</th><th scope="col" className="r">Current allocation</th><th scope="col" className="r">New ownership %</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.id}><td><code>{r.id}</code><input type="hidden" name="id" value={r.id} /></td>
                <td><input name="name" defaultValue={r.name} aria-label={`Display name for ${r.id}`} maxLength={80} required disabled={!canEdit} style={{ width: '100%' }} /></td>
                <td className="r num">{r.shownPct}% <span className="muted">({r.exact})</span></td>
                <td className="r"><input name="pct" inputMode="decimal" value={vals[i]} placeholder={illustrative ? 'e.g. 7.1429' : ''} disabled={!canEdit} onChange={e => setVals(v => v.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`New ownership percentage for ${r.id}`} aria-invalid={vals[i] !== '' && parsed[i] === null} style={{ width: 120, textAlign: 'right' }} required /></td></tr>
            ))}</tbody>
            <tfoot><tr><th scope="row" colSpan={3} className="r">Running total of the new percentages</th><td className="r num"><b className={exact100 ? 'pos' : 'neg'}>{shown}%</b></td></tr></tfoot>
          </table>
        </div>
        <div className="actions" style={{ marginTop: 12 }}>
          <button type="submit" disabled={!canEdit || !exact100}>Save Real Allocations</button>
          <span className="muted" role="status" aria-live="polite">{msg}</span>
        </div>
      </form>
      {canEdit && !illustrative && (
        <form action={resetAction} style={{ marginTop: 12 }}><button type="submit" className="ghost" title="Puts every family back to the equal illustrative split">Reset to illustrative equal split</button></form>
      )}
    </>
  );
}
