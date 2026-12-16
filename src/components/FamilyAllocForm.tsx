'use client';
import { useState } from 'react';

const RE = /^\d{1,3}(?:\.\d{1,4})?$/;
const units = (s: string): bigint | null => { const t = s.trim(); if (!RE.test(t)) return null; const [i, f = ''] = t.split('.'); const u = BigInt(i) * 10000n + BigInt(f.padEnd(4, '0')); return u > 1_000_000n ? null : u; };

/**
 * Turns pasted spreadsheet text into 14 (name, percent) pairs. One family per line, split on tab, semicolon or comma.
 * The LAST cell is the percentage (a trailing % is fine). A first cell like "fam-07" picks the row; otherwise lines fill the rows in order.
 * Nothing is saved here: it only fills the table, and the exact-100% check and the server validation still decide.
 */
/** Splits one pasted line on tab, semicolon or comma, but not inside double quotes, and strips those quotes. */
function splitCells(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (const ch of line) { if (ch === '"') { q = !q; continue; } if (!q && (ch === '\t' || ch === ';' || ch === ',')) { out.push(cur.trim()); cur = ''; } else cur += ch; }
  out.push(cur.trim()); return out.filter(c => c !== '');
}

export function parsePasted(text: string, ids: string[]): { names: (string | undefined)[]; pcts: string[]; problems: string[] } {
  const names: (string | undefined)[] = ids.map(() => undefined); const pcts = ids.map(() => ''); const problems: string[] = [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean); let next = 0;
  if (lines.length > ids.length) problems.push(`Found ${lines.length} lines but there are ${ids.length} families.`);
  lines.slice(0, ids.length).forEach((line, n) => {
    const cells = splitCells(line);
    const pct = (cells.pop() ?? '').replace(/%$/, '').trim();
    let idx = next; if (cells.length && /^fam-\d{2}$/i.test(cells[0])) { idx = ids.indexOf(cells.shift()!.toLowerCase()); if (idx < 0) { problems.push(`Line ${n + 1}: unknown family id.`); return; } } else next += 1;
    if (!RE.test(pct)) { problems.push(`Line ${n + 1}: "${pct}" is not a percentage (0 to 100, up to 4 decimals).`); return; }
    pcts[idx] = pct; if (cells.length) names[idx] = cells.join(', ');
  });
  if (lines.length < ids.length) problems.push(`Only ${lines.length} of ${ids.length} families were pasted.`);
  return { names, pcts, problems };
}

/** 14 rows: id, editable name, editable percentage. Integer arithmetic only, so the running total never shows float noise. */
export function FamilyAllocForm({ rows, action, resetAction, canEdit, illustrative }: {
  rows: { id: string; name: string; pct: string; exact: string; shownPct: string }[]; action: (fd: FormData) => void; resetAction: (fd: FormData) => void; canEdit: boolean; illustrative: boolean;
}) {
  const [vals, setVals] = useState(rows.map(r => (illustrative ? '' : r.pct)));
  const [names, setNames] = useState(rows.map(r => r.name)); const [paste, setPaste] = useState(''); const [pasteMsg, setPasteMsg] = useState('');
  const applyPaste = () => { const r = parsePasted(paste, rows.map(x => x.id)); setVals(v => v.map((x, i) => (r.pcts[i] !== '' ? r.pcts[i] : x))); setNames(n => n.map((x, i) => r.names[i] ?? x)); setPasteMsg(r.problems.length ? r.problems.join(' ') : 'Filled the table. Check the names and the total, then save.'); };
  const parsed = vals.map(units); const allValid = parsed.every(p => p !== null);
  const total = parsed.reduce<bigint>((s, p) => s + (p ?? 0n), 0n); const exact100 = allValid && total === 1_000_000n;
  const shown = (Number(total) / 10_000).toFixed(4);
  const msg = !canEdit ? 'View only. Only Karthik on the live pilot can change allocations.' : exact100 ? 'Total is exactly 100.0000%. Ready to save.' : !allValid ? 'Every family needs a valid percentage (0 to 100, up to 4 decimals, no negatives).' : `Total is ${shown}%. It must be exactly 100.0000%.`;
  return (
    <>
      {canEdit && (
        <div className="paste" style={{ marginBottom: 16 }}>
          <label htmlFor="paste-alloc"><b>Paste from a spreadsheet</b> <span className="muted">One family per line: name and percentage, or family id, name and percentage. Fills the table below; nothing is saved until you press Save.</span></label>
          <textarea id="paste-alloc" rows={5} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'fam-01\tSharma family\t9.5\nfam-02\tIyer family\t6.25'} style={{ width: '100%', fontFamily: 'var(--mono, monospace)' }} />
          <div className="actions" style={{ marginTop: 8 }}><button type="button" className="ghost" onClick={applyPaste} disabled={!paste.trim()}>Fill the table</button><span className="muted" role="status" aria-live="polite">{pasteMsg}</span></div>
        </div>
      )}
      <form action={action}>
        <div className="tablewrap" tabIndex={0} role="region" aria-label="Family allocation table, scrollable">
          <table><caption className="sr-only">Family allocations</caption>
            <thead><tr><th scope="col">Family id</th><th scope="col">Display name</th><th scope="col" className="r">Current allocation</th><th scope="col" className="r">New ownership %</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.id}><td><code>{r.id}</code><input type="hidden" name="id" value={r.id} /></td>
                <td><input name="name" value={names[i]} onChange={e => setNames(n => n.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Display name for ${r.id}`} maxLength={80} required disabled={!canEdit} style={{ width: '100%' }} /></td>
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
