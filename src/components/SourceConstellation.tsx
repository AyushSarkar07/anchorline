'use client';
import { useState } from 'react';

export interface SourceNode { id: string; name: string; kind: string; enabled: boolean; base: number; score: number; confidence: number; considered: number; traded: number; completed: number; wins: number; losses: number; avgReturn: number | null }
export interface SourceDetail { history: { at: string; trade: string; outcome: string; credit: number; before: number; after: number }[]; byDecision: { TRADE: number; WATCH: number; REJECT: number }; avgTrust: number | null; recent: { id: string; ticker: string; decision: string; headline: string; at: string }[] }
const W = 760, H = 440, L = 64, R = 30, T = 26, B = 56;
const ist = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** Sources as a field of points: across = events evaluated (square-root scale), up = current reliability, size = confidence in that estimate.
 *  A thread from the base trust to the current score shows how far learning has moved a source. Nothing here is computed beyond what the records hold. */
export function SourceConstellation({ nodes, details, minTrust }: { nodes: SourceNode[]; details: Record<string, SourceDetail>; minTrust: number }) {
  const [sel, setSel] = useState<string | null>([...nodes].sort((a, b) => b.considered - a.considered)[0]?.id ?? null);
  if (!nodes.length) return <div className="empty">No sources registered yet. The worker registers them on its first start.</div>;
  const maxN = Math.max(1, ...nodes.map(n => n.considered)); const sx = (n: number) => L + (Math.sqrt(n) / Math.sqrt(maxN)) * (W - L - R - 30) + 14;
  const ys = nodes.flatMap(n => [n.score, n.base]).concat(minTrust); const lo = Math.max(0, Math.floor((Math.min(...ys) - 0.08) * 10) / 10), hi = Math.min(1, Math.ceil((Math.max(...ys) + 0.08) * 10) / 10);
  const sy = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = Array.from({ length: Math.round((hi - lo) * 10) + 1 }, (_, i) => +(lo + i / 10).toFixed(1));
  const xt = [0, 1, 4, 16, 36, 64, 100, 144, 196, 256].filter(v => v <= maxN * 1.02).concat([maxN]).filter((v, i, a) => a.indexOf(v) === i);
  // Sources with the same evidence and score would sit on one point, so they are nudged apart sideways and their labels stacked.
  const placed: { id: string; x: number; y: number; r: number; k: number }[] = [];
  for (const n of [...nodes].sort((a, b) => b.confidence - a.confidence)) {
    const r = 6 + n.confidence * 16; let x = sx(n.considered); const y = sy(n.score);
    const k = placed.filter(q => Math.abs(q.x - x) < 26 && Math.abs(q.y - y) < 26).length; x += k * 26;
    placed.push({ id: n.id, x, y, r, k });
  }
  const pos = (id: string) => placed.find(p => p.id === id)!;
  const cur = nodes.find(n => n.id === sel) ?? nodes[0]; const d = details[cur.id];
  const acc = cur.wins + cur.losses > 0 ? (cur.wins / (cur.wins + cur.losses)) * 100 : null; const delta = cur.score - cur.base;
  const key = (e: React.KeyboardEvent, id: string) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(id); } };
  return (
    <div className="const">
      <div className="const-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Source constellation. Each point is a news source; across is events evaluated, up is current reliability, size is confidence. Select a source to read its history.">
          <defs><pattern id="hatchN" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#111820" strokeOpacity=".55" strokeWidth="2" /></pattern></defs>
          {ticks.map(t => <g key={t}><line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} className="cgrid" /><text x={L - 10} y={sy(t) + 4} textAnchor="end" className="caxis">{t.toFixed(1)}</text></g>)}
          {xt.filter((v, i, a) => i === a.length - 1 ? sx(v) - sx(a[i - 1]) > 34 : true).map(v => <g key={v}><line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} className="cgrid v" /><text x={sx(v)} y={H - B + 18} textAnchor="middle" className="caxis">{v}</text></g>)}
          <line x1={L} x2={W - R} y1={sy(minTrust)} y2={sy(minTrust)} className="cgate" /><text x={W - R} y={sy(minTrust) - 6} textAnchor="end" className="cgatet">minimum trust to cause a trade {minTrust.toFixed(2)}</text>
          <text x={(L + W - R) / 2} y={H - 10} textAnchor="middle" className="clabel">Events evaluated (square-root scale)</text>
          <text transform={`rotate(-90 14 ${(T + H - B) / 2})`} x="14" y={(T + H - B) / 2} textAnchor="middle" className="clabel">Current reliability</text>
          {nodes.map(n => <line key={n.id + 't'} x1={pos(n.id).x} x2={pos(n.id).x} y1={sy(n.base)} y2={sy(n.score)} className={`cthread ${n.score >= n.base ? 'up' : 'down'}`} />)}
          {nodes.map(n => {
            const { r, x: px, y: py } = pos(n.id); const on = n.id === cur.id; const crowded = placed.some(q => q.id !== n.id && Math.abs(q.x - px) < 110 && Math.abs(q.y - py) < 20); const flip = px > W * 0.72; const dd = n.score - n.base; const cls = dd > 0.005 ? 'up' : dd < -0.005 ? 'down' : 'flat';
            return (
              <g key={n.id} className={`cnode ${cls} ${n.completed > 0 ? 'seen' : 'prior'} ${on ? 'on' : ''}`} transform={`translate(${px},${py})`} tabIndex={0} role="button" aria-pressed={on}
                aria-label={`${n.name}: reliability ${n.score.toFixed(3)}, ${n.considered} events evaluated, confidence ${(n.confidence * 100).toFixed(0)} percent`} onClick={() => setSel(n.id)} onKeyDown={e => key(e, n.id)}>
                <circle r={Math.max(r + 4, 16)} className="hit" />{on && <circle r={r + 7} className="halo" />}
                <circle r={r} className="body" />
                {n.completed === 0 && <circle r={r} className="hatch" />}
                {(on || !crowded) && <text x={flip ? -(r + 8) : r + 8} y={4} textAnchor={flip ? 'end' : 'start'} className="cname">{n.name.replace(/ \(.*\)/, '').replace('Federal Reserve — press releases', 'Federal Reserve').replace('US BLS — latest releases', 'US BLS')}</text>}
              </g>);
          })}
        </svg>
        <ul className="const-list" aria-label="Sources">{nodes.map(n => <li key={n.id}><button type="button" aria-pressed={n.id === cur.id} className={n.id === cur.id ? 'on' : ''} onClick={() => setSel(n.id)}><span>{n.name.replace(/ \(.*\)/, '').replace('Federal Reserve — press releases', 'Federal Reserve').replace('US BLS — latest releases', 'US BLS')}</span><b className="mono">{n.score.toFixed(2)}</b></button></li>)}</ul>
        <p className="const-key"><span><i className="k up" />above its base trust</span><span><i className="k down" />below its base trust</span><span><i className="k flat" />unchanged, prior-dominated</span><span><i className="k seen" />solid: has completed trades</span><span><i className="k prior" />hatched: no completed trades yet</span><span>points with identical values are nudged sideways</span></p>
      </div>
      <article className="const-profile" aria-live="polite" aria-label={`Profile of ${cur.name}`}>
        <p className="eyebrow-d">{cur.kind} source{!cur.enabled && ' · disabled'}</p>
        <h2>{cur.name}</h2>
        <div className="cp-score"><b className="mono">{cur.score.toFixed(3)}</b><span className={delta > 0.005 ? 'g' : delta < -0.005 ? 'c' : ''}>{delta >= 0 ? '+' : '−'}{Math.abs(delta).toFixed(3)} from base {cur.base.toFixed(2)}</span></div>
        <dl className="cp-facts">
          <div><dt>Events evaluated</dt><dd className="mono">{cur.considered}</dd></div>
          <div><dt>Led to a trade</dt><dd className="mono">{cur.traded}</dd></div>
          <div><dt>Completed (credit)</dt><dd className="mono">{cur.completed.toFixed(1)}</dd></div>
          <div><dt>Confidence</dt><dd className="mono">{(cur.confidence * 100).toFixed(0)}%</dd></div>
          <div><dt>Directional accuracy</dt><dd className="mono">{acc != null ? `${acc.toFixed(0)}%` : 'none yet'}</dd></div>
          <div><dt>Average return</dt><dd className="mono">{cur.avgReturn != null ? `${cur.avgReturn >= 0 ? '+' : ''}${cur.avgReturn.toFixed(2)}%` : 'none yet'}</dd></div>
        </dl>
        <p className="cp-note">{cur.completed === 0 ? 'No trade credited to this source has closed yet, so its score is still its starting trust. Confidence rises only as outcomes arrive.' : `${cur.wins.toFixed(1)} credit-weighted wins and ${cur.losses.toFixed(1)} losses so far.`}</p>
        {d && <>
          <h3>How it has shaped decisions</h3>
          <p className="cp-note">Primary source for <b>{d.byDecision.TRADE + d.byDecision.WATCH + d.byDecision.REJECT}</b> opportunities: <b>{d.byDecision.TRADE}</b> trade, <b>{d.byDecision.WATCH}</b> watch, <b>{d.byDecision.REJECT}</b> reject{d.avgTrust != null && <>, scored with an average credibility of {d.avgTrust.toFixed(3)}</>}.</p>
          {d.recent.length > 0 && <ul className="cp-recent">{d.recent.map(r => <li key={r.id}><a href={`/ops/ledger/${r.id}`}><b className="mono">{r.ticker}</b> <span className={`dpill ${r.decision.toLowerCase()}`}>{r.decision}</span> {r.headline}</a></li>)}</ul>}
          <h3>Score history</h3>
          {d.history.length === 0 ? <p className="cp-note">No score changes yet: scores move only when a trade credited to this source closes.</p> : <table className="cp-hist"><thead><tr><th scope="col">When (IST)</th><th scope="col">Outcome</th><th scope="col" className="r">Before</th><th scope="col" className="r">After</th></tr></thead><tbody>{d.history.map((h, i) => <tr key={i}><td className="mono">{ist.format(new Date(h.at))}</td><td>{h.outcome.replace(/_/g, ' ')}</td><td className="r mono">{h.before.toFixed(3)}</td><td className="r mono">{h.after.toFixed(3)}</td></tr>)}</tbody></table>}
        </>}
      </article>
    </div>
  );
}
