import React from 'react';
import { fmtIST } from '@/lib/calendar';
import { TableTools } from './TableTools';

export const Usd = ({ v, d = 2, signed = false }: { v: number | null | undefined; d?: number; signed?: boolean }) => {
  if (v == null || Number.isNaN(v)) return <span className="muted">n/a</span>;
  if (Math.abs(v) < 0.5 * 10 ** -d) v = 0; // never print -$0.00
  const s = (v < 0 ? '-$' : signed && v > 0 ? '+$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return <span className={`num ${signed ? (v > 0 ? 'pos' : v < 0 ? 'neg' : '') : ''}`}>{s}</span>;
};
export const Pct = ({ v, d = 2, signed = true }: { v: number | null | undefined; d?: number; signed?: boolean }) =>
  v == null || Number.isNaN(v) ? <span className="muted">n/a</span> : <span className={`num ${signed ? (v > 0 ? 'pos' : v < 0 ? 'neg' : '') : ''}`}>{signed && v > 0 ? '+' : ''}{v.toFixed(d)}%</span>;
export const Time = ({ d }: { d: Date | string | null | undefined }) => <span className="num" title={d ? new Date(d).toISOString() : ''}>{fmtIST(d as any)}</span>;

export function Stat({ label, children, note }: { label: string; children: React.ReactNode; note?: React.ReactNode }) {
  return <div className="card stat"><div className="label">{label}</div><div className="value">{children}</div>{note && <div className="note">{note}</div>}</div>;
}
export function Pill({ kind = 'info', children }: { kind?: 'ok' | 'bad' | 'mid' | 'info' | 'copper'; children: React.ReactNode }) { return <span className={`pill ${kind}`}>{children}</span>; }

const STATUS_KIND: Record<string, 'ok' | 'bad' | 'mid' | 'info' | 'copper'> = {
  open: 'ok', closed: 'info', closing: 'mid', order_submitted: 'copper', partially_filled: 'mid', exception: 'bad', rejected: 'bad', cancelled: 'bad',
  TRADE: 'ok', WATCH: 'mid', REJECT: 'bad', eligible: 'info', risk_blocked: 'bad', broker_not_configured: 'bad', new: 'info', analysed: 'info', duplicate: 'mid', skipped: 'mid', analysing: 'copper',
  applied: 'ok', ignored_unauthorised: 'bad', not_a_command: 'info', pending_llm: 'mid', sent: 'ok', failed: 'bad', queued: 'mid', ok: 'ok',
};
const LABELS: Record<string, string> = { order_submitted: 'Order submitted', partially_filled: 'Partially filled', risk_blocked: 'Risk blocked', broker_not_configured: 'Broker not configured', ignored_unauthorised: 'Ignored (unauthorised)', not_a_command: 'Not a command', pending_llm: 'Awaiting LLM', eligible: 'Monitoring' };
export function Status({ s }: { s: string }) { return <Pill kind={STATUS_KIND[s] ?? 'info'}>{LABELS[s] ?? s.replace(/_/g, ' ')}</Pill>; }

export function Empty({ children }: { children: React.ReactNode }) { return <div className="empty">{children}</div>; }

export function Table({ head, rows, empty, right = [], name, tools = true }: { head: string[]; rows: React.ReactNode[][]; empty: string; right?: number[]; name?: string; tools?: boolean }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const table = (
    <table><caption className="sr-only">{name ?? head.slice(0, 3).join(', ')}</caption><thead><tr>{head.map((h, i) => <th scope="col" key={h + i} className={right.includes(i) ? 'r' : ''}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={right.includes(j) ? 'r' : ''}>{c}</td>)}</tr>)}</tbody></table>
  );
  if (!tools || rows.length < 2) return <div className="tablewrap" tabIndex={0} role="region" aria-label={`${name ?? head[0]} table, scrollable`}>{table}</div>;
  return <TableTools name={(name ?? head[0]).toLowerCase().replace(/[^a-z0-9]+/g, '-')} search={rows.length >= 6}>{table}</TableTools>;
}

export function Bar({ pct, cap, kind }: { pct: number; cap?: number; kind?: 'warn' | 'bad' | 'good' }) {
  const w = Math.max(0, Math.min(100, cap ? (pct / (cap * 1.25)) * 100 : pct));
  return <div className="bar"><i className={kind} style={{ width: `${w}%` }} />{cap ? <span className="cap" style={{ left: `${(cap / (cap * 1.25)) * 100}%` }} title={`cap ${cap}%`} /> : null}</div>;
}

/** Honest line chart: needs real points, titled, axis-labelled, period stated. */
export function LineChart({ title, yLabel, xLabel, points, baseline, fmt = (v: number) => v.toFixed(0), note }: { title: string; yLabel: string; xLabel: string; points: { x: Date; y: number }[]; baseline?: { y: number; label: string }; fmt?: (v: number) => string; note?: string }) {
  if (points.length < 2) return <div className="chart"><h3>{title}</h3><Empty>Not enough snapshots yet to draw a curve ({points.length} recorded). Snapshots are taken every 10 minutes while the US market is open.</Empty></div>;
  const W = 760, H = 270, L = 96, R = 16, T = 32, B = 50;
  const xs = points.map(p => p.x.getTime()); const ys = points.map(p => p.y).concat(baseline ? [baseline.y] : []);
  const x0 = Math.min(...xs), x1 = Math.max(...xs); let y0 = Math.min(...ys), y1 = Math.max(...ys); // Honest axis: never zoom into noise. Keep at least a ±0.75% band around the baseline (or the data's own centre).
  const mid = baseline ? baseline.y : (y0 + y1) / 2; const minHalf = Math.abs(mid) * 0.0075;
  y0 = Math.min(y0, mid - minHalf); y1 = Math.max(y1, mid + minHalf); const pad = (y1 - y0) * 0.1; y0 -= pad; y1 += pad;
  const X = (t: number) => L + ((t - x0) / (x1 - x0 || 1)) * (W - L - R); const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x.getTime()).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const ticks = [0, 1, 2, 3].map(i => y0 + ((y1 - y0) * i) / 3);
  return (
    <div className="chart"><h3>{title}</h3>
      <div className="plot"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="#e7dfcb" /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7280" fontFamily="var(--mono)">{fmt(t)}</text></g>)}
        {baseline && <g><line x1={L} x2={W - R} y1={Y(baseline.y)} y2={Y(baseline.y)} stroke="#b87333" strokeDasharray="5 4" /><line x1={L} x2={L + 26} y1={13} y2={13} stroke="#b87333" strokeDasharray="5 4" /><text x={L + 34} y={17} fontSize="11.5" fill="#8f5726">{baseline.label}</text></g>}
        <path d={path} fill="none" stroke="#13294b" strokeWidth="2" />
        {points.length <= 60 && points.map((p, i) => <circle key={i} cx={X(p.x.getTime())} cy={Y(p.y)} r="3" fill="#13294b"><title>{`${fmtIST(p.x)}: ${fmt(p.y)}`}</title></circle>)}
        <text x={L} y={H - 24} fontSize="11" fill="#6b7280">{fmtIST(points[0].x)}</text><text x={W - R} y={H - 24} fontSize="11" textAnchor="end" fill="#6b7280">{fmtIST(points[points.length - 1].x)}</text>
        <text x={(L + W - R) / 2} y={H - 6} fontSize="11.5" textAnchor="middle" fill="#374151">{xLabel}</text>
        <text transform={`rotate(-90 12 ${(T + H - B) / 2})`} x="12" y={(T + H - B) / 2} fontSize="11.5" textAnchor="middle" fill="#374151">{yLabel}</text>
      </svg></div><div className="muted" style={{ fontSize: 12 }}>{points.length} recorded snapshots joined by a line; the vertical axis spans at least ±0.75% around the baseline so small moves are not exaggerated.{note ? ' ' + note : ''}</div>
      <details><summary>Show the {points.length} data points as a table</summary><div className="tablewrap" tabIndex={0} role="region" aria-label={`${title} data`}><table><thead><tr><th scope="col">Time (IST)</th><th scope="col" className="r">{yLabel}</th></tr></thead><tbody>{points.map((p, i) => <tr key={i}><td className="num">{fmtIST(p.x)}</td><td className="r num">{fmt(p.y)}</td></tr>)}</tbody></table></div></details></div>
  );
}

export function Journey({ steps }: { steps: { label: string; state: 'done' | 'fail' | 'todo'; detail: string }[] }) {
  return <div className="journey">{steps.map((s, i) => <div key={i} className={`step ${s.state}`}>{s.label}<b>{s.detail}</b></div>)}</div>;
}
export function KV({ rows }: { rows: [string, React.ReactNode][] }) { return <dl className="kv">{rows.map(([k, v], i) => <React.Fragment key={i}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>; }
export const ext = (url: string | null | undefined, text?: string) => url ? <a href={url} target="_blank" rel="noopener noreferrer">{text ?? url}</a> : <span className="muted">n/a</span>;
