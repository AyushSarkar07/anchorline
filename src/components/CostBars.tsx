import React from 'react';

export interface CostDay { day: string; usd: number; tokens: number }
const W = 760, H = 190, L = 64, R = 24, T = 22, B = 36;
const usd = (v: number) => '$' + v.toFixed(2);

/** Daily model cost at list price as bars, with the running total as a line. Only recorded days are drawn. */
export function CostBars({ days }: { days: CostDay[] }) {
  if (!days.length) return <div className="empty">No analyses recorded yet, so there is no daily cost to draw.</div>;
  const max = Math.max(0.01, ...days.map(d => d.usd)); let run = 0; days.forEach(d => { run += d.usd; });
  const bw = Math.min(70, (W - L - R) / days.length - 18); const x = (i: number) => L + ((i + 0.5) * (W - L - R)) / days.length; const y = (v: number, m: number) => T + (1 - v / m) * (H - T - B);
  return (
    <figure className="cbars">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Daily model cost at list price. ${days.map(d => `${d.day}: ${usd(d.usd)}`).join('. ')}.`}>
        {[0, 0.5, 1].map(f => <g key={f}><line x1={L} x2={W - R} y1={y(max * f, max)} y2={y(max * f, max)} className="cgrid" /><text x={L - 10} y={y(max * f, max) + 4} textAnchor="end" className="caxis">{usd(max * f)}</text></g>)}
        {days.map((d, i) => <g key={d.day}><rect x={x(i) - bw / 2} y={y(d.usd, max)} width={bw} height={H - B - y(d.usd, max)} className="cbar"><title>{`${d.day}: ${usd(d.usd)} at list price, ${d.tokens.toLocaleString('en-US')} tokens`}</title></rect><text x={x(i)} y={y(d.usd, max) - 7} textAnchor="middle" className="cval">{usd(d.usd)}</text><text x={x(i)} y={H - B + 18} textAnchor="middle" className="caxis">{d.day.slice(5)}</text></g>)}
      </svg>
      <figcaption><span><i className="sw bar" />Model cost that day, at list price</span><span>Running total <b className="mono">{usd(run)}</b></span></figcaption>
    </figure>
  );
}
