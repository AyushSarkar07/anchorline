'use client';
import { useState } from 'react';

/** 14 rows of name + percentage with a live running total. The server action re-validates everything. */
export function FamilyAllocForm({ rows, action }: { rows: { id: string; name: string; pct: number }[]; action: (fd: FormData) => void }) {
  const [vals, setVals] = useState(rows.map(r => String(r.pct)));
  const total = vals.reduce((s, v) => s + (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0), 0);
  const ok = Math.abs(total - 100) < 0.00005 && vals.every(v => v.trim() !== '' && parseFloat(v) >= 0);
  return (
    <form action={action}>
      <div className="tablewrap" tabIndex={0} role="region" aria-label="Family allocation inputs, scrollable">
        <table><caption className="sr-only">Family allocations</caption>
          <thead><tr><th scope="col">Family id</th><th scope="col">Family name</th><th scope="col" className="r">Allocation %</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id}><td><code>{r.id}</code><input type="hidden" name="id" value={r.id} /></td>
              <td><input name="name" defaultValue={r.name} aria-label={`Name for ${r.id}`} maxLength={80} required style={{ width: '100%' }} /></td>
              <td className="r"><input name="pct" inputMode="decimal" value={vals[i]} onChange={e => setVals(v => v.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Allocation percent for ${r.id}`} style={{ width: 110, textAlign: 'right' }} required /></td></tr>
          ))}</tbody>
          <tfoot><tr><th scope="row" colSpan={2} className="r">Total</th><td className="r num"><b className={ok ? 'pos' : 'neg'}>{total.toFixed(4)}%</b></td></tr></tfoot>
        </table>
      </div>
      <div className="actions" style={{ marginTop: 12 }}>
        <button type="submit" disabled={!ok}>Save real allocations</button>
        <span className="muted" role="status" aria-live="polite">{ok ? 'Total is 100%. Ready to save.' : `Total must be exactly 100% (now ${total.toFixed(4)}%).`}</span>
      </div>
    </form>
  );
}
