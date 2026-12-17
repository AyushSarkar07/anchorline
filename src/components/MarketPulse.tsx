'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface PulsePoint { t: number; v: number }
export interface PulseEvent { t: number; kind: 'entry' | 'exit'; ticker: string; pnl: number | null }
export interface PulseTrade { ticker: string; entryAt: number | null; exitAt: number | null; pnl: number | null; returnPct: number | null }
type Range = 'session' | 'three' | 'all';
const RANGES: { k: Range; label: string; ms: number | null }[] = [{ k: 'session', label: 'Last 24 h', ms: 24 * 3600e3 }, { k: 'three', label: '3 days', ms: 3 * 86400e3 }, { k: 'all', label: 'Since launch', ms: null }];
const ist = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const usd = (v: number, d = 0) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${usd(Math.abs(v), d)}`;

/** The performance plane. Only recorded snapshots are drawn; nothing is smoothed, extrapolated or invented.
 *  On a phone it is redrawn on a narrower plane with larger type, and the trades are listed in words underneath. */
export function MarketPulse({ points, events, trades, initial, source }: { points: PulsePoint[]; events: PulseEvent[]; trades: PulseTrade[]; initial: number; source: string }) {
  const [range, setRange] = useState<Range>('all');
  const [hover, setHover] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => { const m = window.matchMedia('(max-width: 640px)'); const f = () => setNarrow(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const view = useMemo(() => {
    const last = points.at(-1)?.t ?? 0; const r = RANGES.find(x => x.k === range)!;
    const sel = r.ms ? points.filter(p => p.t >= last - r.ms!) : points;
    return sel.length >= 2 ? sel : points;
  }, [points, range]);
  if (points.length < 2) return <div className="pulse-empty">The curve appears once two portfolio snapshots have been recorded ({points.length} so far). Snapshots are taken every 10 minutes while the US market is open.</div>;

  const W = narrow ? 380 : 1000, H = narrow ? 300 : 330, L = narrow ? 58 : 78, R = narrow ? 14 : 24, T = narrow ? 30 : 40, B = narrow ? 36 : 40;
  const x0 = view[0].t, x1 = view.at(-1)!.t; const vs = view.map(p => p.v).concat(initial);
  let y0 = Math.min(...vs), y1 = Math.max(...vs); const half = initial * 0.0075; y0 = Math.min(y0, initial - half); y1 = Math.max(y1, initial + half); const pad = (y1 - y0) * 0.12; y0 -= pad; y1 += pad;
  const X = (t: number) => L + ((t - x0) / (x1 - x0 || 1)) * (W - L - R); const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const line = view.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${X(x1).toFixed(1)},${Y(initial).toFixed(1)} L${X(x0).toFixed(1)},${Y(initial).toFixed(1)} Z`;
  const ticks = (narrow ? [0, 1, 2] : [0, 1, 2, 3]).map(i => y0 + ((y1 - y0) * i) / (narrow ? 2 : 3));
  const nearest = (t: number) => view.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b), view[0]);
  const seen: Record<string, number> = {};
  const marks = events.filter(e => e.t >= x0 && e.t <= x1).map(e => { const p = nearest(e.t); const k = String(Math.round(X(p.t) / 16)); const idx = (seen[k] = (seen[k] ?? -1) + 1); return { ...e, x: X(p.t), y: Y(p.v), dy: idx % 2 === 0 ? -14 - 13 * Math.floor(idx / 2) : 26 + 13 * Math.floor(idx / 2) }; });
  const h = hover != null ? view[Math.max(0, Math.min(view.length - 1, hover))] : null;
  const move = (clientX: number) => { const b = svg.current!.getBoundingClientRect(); const px = ((clientX - b.left) / b.width) * W; const t = x0 + ((px - L) / (W - L - R)) * (x1 - x0); setHover(view.indexOf(nearest(t))); };
  const key = (e: React.KeyboardEvent) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setHover(i => { const n = (i ?? view.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1); return Math.max(0, Math.min(view.length - 1, n)); }); } if (e.key === 'Escape') setHover(null); };
  const lastP = view.at(-1)!; const up = lastP.v >= initial;
  return (
    <div className="pulse">
      <div className="pulse-head">
        <div className="tabs" role="tablist" aria-label="Time range">{RANGES.map(r => <button key={r.k} role="tab" aria-selected={range === r.k} className={range === r.k ? 'on' : ''} onClick={() => { setRange(r.k); setHover(null); }}>{r.label}</button>)}</div>
        <div className="legend"><span><i className="lg base" />Starting equity {usd(initial)}</span><span><i className="lg entry" />Entry</span><span><i className="lg exit" />Exit at a gain</span><span><i className="lg lossx" />Exit at a loss</span></div>
      </div>
      <div className="plot-wrap">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Portfolio equity from ${ist.format(x0)} to ${ist.format(x1)}: ${view.length} recorded snapshots, last ${usd(lastP.v, 2)}, ${up ? 'above' : 'below'} the ${usd(initial)} start. Use the arrow keys to read each snapshot.`}
          tabIndex={0} onKeyDown={key} onBlur={() => setHover(null)} onPointerMove={e => move(e.clientX)} onPointerLeave={() => setHover(null)}>
          <defs><linearGradient id="pulseFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#D69B55" stopOpacity=".28" /><stop offset="1" stopColor="#D69B55" stopOpacity="0" /></linearGradient></defs>
          {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className="grid" /><text x={L - 10} y={Y(t) + 4} textAnchor="end" className="axis">{usd(t)}</text></g>)}
          <line x1={L} x2={W - R} y1={Y(initial)} y2={Y(initial)} className="base" />
          <path d={area} fill="url(#pulseFill)" className="area" />
          <path d={line} className="curve" pathLength={1} />
          {view.length <= 80 && !narrow && view.map((p, i) => <circle key={i} cx={X(p.t)} cy={Y(p.v)} r={hover === i ? 5 : 2.4} className="pt" />)}
          {marks.map((m, i) => {
            const loss = m.kind === 'exit' && m.pnl != null && m.pnl < 0;
            return (
              <g key={i} className={`mk ${m.kind}`} transform={`translate(${m.x},${m.y})`}>
                {m.kind === 'entry' ? <path d="M0 -8 L7 0 L0 8 L-7 0 Z" className="entry" /> : loss ? <g className="loss"><circle r="7" /><path d="M-3.2 -3.2L3.2 3.2M3.2 -3.2L-3.2 3.2" /></g> : <circle r="6.5" className="gain" />}
                {!narrow && <text y={m.dy} textAnchor="middle" className="mktext">{m.ticker}{m.kind === 'exit' && m.pnl != null ? ` ${signed(m.pnl, 0)}` : ''}</text>}
                <title>{`${m.kind === 'entry' ? 'Entered' : 'Exited'} ${m.ticker}${m.pnl != null ? ` (${signed(m.pnl, 2)})` : ''}`}</title>
              </g>
            );
          })}
          {h && <g><line x1={X(h.t)} x2={X(h.t)} y1={T - 8} y2={H - B} className="cross" /><circle cx={X(h.t)} cy={Y(h.v)} r="5.5" className="hot" /></g>}
          <text x={L} y={H - 10} className="axis">{ist.format(x0)}</text><text x={W - R} y={H - 10} textAnchor="end" className="axis">{ist.format(x1)}</text>
        </svg>
        {h && <div className="tip" style={{ left: `${Math.min(88, Math.max(12, (X(h.t) / W) * 100))}%` }} role="status"><b className="mono">{usd(h.v, 2)}</b><span className={h.v >= initial ? 'g' : 'c'}>{signed(h.v - initial)} vs start</span><span>{ist.format(h.t)} IST</span></div>}
      </div>
      {trades.length > 0 && (
        <ul className="pulse-trades" aria-label="Trades on this chart">{trades.map((t, i) => (
          <li key={i}><b className="mono">{t.ticker}</b><span>entered {t.entryAt ? ist.format(t.entryAt) : 'n/a'}</span><span>{t.exitAt ? `exited ${ist.format(t.exitAt)}` : 'still open'}</span>{t.pnl != null && <span className={`mono ${t.pnl >= 0 ? 'g' : 'c'}`}>{t.pnl >= 0 ? '▲' : '▼'} {signed(t.pnl)}{t.returnPct != null ? ` (${t.returnPct >= 0 ? '+' : '−'}${Math.abs(t.returnPct).toFixed(2)}%)` : ''}</span>}</li>))}</ul>
      )}
      <p className="pulse-foot">Source: {source}. {points.length} snapshots recorded, last at {ist.format(points.at(-1)!.t)} IST. Markers sit at the snapshot nearest each recorded trade time.</p>
      <details className="alt"><summary>Show the {view.length} plotted snapshots as a table</summary>
        <div className="tablewrap" tabIndex={0} role="region" aria-label="Plotted snapshots, scrollable"><table><thead><tr><th scope="col">Time (IST)</th><th scope="col" className="r">Equity</th></tr></thead><tbody>{view.map((p, i) => <tr key={i}><td className="num">{ist.format(p.t)}</td><td className="r num">{usd(p.v, 2)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}
