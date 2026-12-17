'use client';
import React, { useEffect, useId, useRef, useState } from 'react';

/**
 * Progressive enhancement for server-rendered tables: click/Enter on a header to sort (asc → desc → original),
 * a text filter over the visible rows, a live row count and CSV export of what is currently shown.
 * The table itself is plain server HTML, so it still reads correctly with JavaScript disabled.
 */
const NUM = /^[−+-]?\$?[\d,]+(\.\d+)?%?$/;
function cellValue(td: HTMLTableCellElement): number | string {
  const iso = td.querySelector('[title]')?.getAttribute('title');
  if (iso && /^\d{4}-\d{2}-\d{2}T/.test(iso)) return Date.parse(iso);
  const s = (td.textContent ?? '').trim().replace(/\s+/g, ' ');
  const compact = s.replace(/\s/g, '').replace('−', '-');
  if (NUM.test(compact)) return parseFloat(compact.replace(/[$,%+]/g, ''));
  const first = parseFloat(compact.replace(/[$,%+]/g, ''));
  if (/^[−+-]?\$?[\d,]+(\.\d+)?%?\(/.test(compact) && !Number.isNaN(first)) return first;
  return s.toLowerCase();
}

export function TableTools({ children, name, search }: { children: React.ReactNode; name: string; search: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [sortLabel, setSortLabel] = useState('');
  const id = useId();

  // sorting
  useEffect(() => {
    const table = root.current?.querySelector('table'); if (!table || !table.tHead || !table.tBodies[0]) return;
    const body = table.tBodies[0]; const heads = Array.from(table.tHead.rows[0].cells);
    Array.from(body.rows).forEach((r, i) => { r.dataset.i = String(i); });
    setTotal(body.rows.length); setShown(body.rows.length);
    let col = -1; let dir: 'asc' | 'desc' | 'none' = 'none';
    const apply = () => {
      const rows = Array.from(body.rows);
      rows.sort((a, b) => {
        if (dir === 'none' || col < 0) return Number(a.dataset.i) - Number(b.dataset.i);
        const x = cellValue(a.cells[col]); const y = cellValue(b.cells[col]);
        const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return (dir === 'asc' ? cmp : -cmp) || Number(a.dataset.i) - Number(b.dataset.i);
      });
      rows.forEach(r => body.appendChild(r));
      heads.forEach((h, i) => h.setAttribute('aria-sort', i === col && dir !== 'none' ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'));
      setSortLabel(dir === 'none' || col < 0 ? '' : `Sorted by ${heads[col].textContent?.trim()} (${dir === 'asc' ? 'ascending' : 'descending'})`);
    };
    const cleanups: (() => void)[] = [];
    heads.forEach((h, i) => {
      h.setAttribute('tabindex', '0'); h.setAttribute('role', 'columnheader'); h.setAttribute('aria-sort', 'none'); h.classList.add('sortable');
      const go = () => { if (col !== i) { col = i; dir = 'asc'; } else dir = dir === 'asc' ? 'desc' : dir === 'desc' ? 'none' : 'asc'; apply(); };
      const key = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
      h.addEventListener('click', go); h.addEventListener('keydown', key);
      cleanups.push(() => { h.removeEventListener('click', go); h.removeEventListener('keydown', key); });
    });
    return () => cleanups.forEach(f => f());
  }, []);

  // filtering
  useEffect(() => {
    const table = root.current?.querySelector('table'); if (!table?.tBodies[0]) return;
    const needle = q.trim().toLowerCase(); let n = 0;
    for (const r of Array.from(table.tBodies[0].rows)) { const hit = !needle || (r.textContent ?? '').toLowerCase().includes(needle); r.hidden = !hit; if (hit) n++; }
    setShown(n);
  }, [q]);

  const exportCsv = () => {
    const table = root.current?.querySelector('table'); if (!table?.tHead) return;
    const esc = (s: string) => `"${s.replace(/\s+/g, ' ').trim().replace(/"/g, '""')}"`;
    const lines = [Array.from(table.tHead.rows[0].cells).map(c => esc(c.textContent ?? '')).join(',')];
    for (const r of Array.from(table.tBodies[0].rows)) if (!r.hidden) lines.push(Array.from(r.cells).map(c => esc(c.textContent ?? '')).join(','));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = `anchorline-${name}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <div ref={root} className="tt">
      <div className="toolbar" role="group" aria-label={`${name} table tools`}>
        {search && <><label htmlFor={id} className="sr-only">Filter the {name.replace(/-/g, ' ').trim()} table rows</label><input id={id} type="search" placeholder="Filter rows…" value={q} onChange={e => setQ(e.target.value)} autoComplete="off" /></>}
        <span className="muted count" role="status" aria-live="polite">{shown === null ? '' : shown === total ? `${total} row${total === 1 ? '' : 's'}` : `${shown} of ${total} rows`}{sortLabel && ` · ${sortLabel}`}</span>
        {q && <button type="button" className="ghost" onClick={() => setQ('')}>Clear filter</button>}
        <button type="button" className="ghost push" onClick={exportCsv}>Export CSV</button>
      </div>
      <div className="tablewrap" tabIndex={0} role="region" aria-label={`${name} table, scrollable`}>{children}</div>
      {shown === 0 && <div className="empty" role="status">No rows match “{q}”. <button type="button" className="ghost" onClick={() => setQ('')}>Clear filter</button></div>}
    </div>
  );
}
