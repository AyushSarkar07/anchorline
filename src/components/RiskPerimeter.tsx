import React from 'react';
import { FIXED_RULES } from '@/lib/policy';

export interface Holding { id: string; ticker: string; exposure: number | null; value: number | null; status: string; href?: string }
const CAP = FIXED_RULES.MAX_STOCK_PCT, GUARD = 9.5, WATCH = 7.5;
const usd = (v: number | null) => (v == null ? 'n/a' : '$' + Math.round(v).toLocaleString('en-US'));

/** Zone of an exposure: the words, the fill pattern and the mark all change, not only the colour. */
export const zoneOf = (x: number | null) => (x == null ? 'none' : x >= GUARD ? 'guard' : x >= WATCH ? 'near' : 'ok');
const ZONE_TEXT = { ok: 'Within limit', near: 'Near the cap', guard: 'At the sell guard', none: 'No price' } as const;

/** Each holding on its own proportional 0 to 10% track: current exposure, the 9.5% sell guard, and the 10% hard cap. */
export function RiskPerimeter({ holdings, compact = false }: { holdings: Holding[]; compact?: boolean }) {
  if (!holdings.length) return <div className="empty">No open positions, so there is no exposure to track. Every stock is held on a 0 to {CAP}% track once a position opens.</div>;
  const rows = [...holdings].sort((a, b) => (b.exposure ?? 0) - (a.exposure ?? 0));
  return (
    <div className={`rperim ${compact ? 'compact' : ''}`}>
      <div className="rp-scale" aria-hidden="true"><span>0%</span><span>2.5%</span><span>5%</span><span>7.5%</span><span className="g">9.5%</span><span>10% cap</span></div>
      <ul>{rows.map(h => {
        const z = zoneOf(h.exposure); const x = h.exposure ?? 0; const left = Math.max(0, CAP - x);
        return (
          <li key={h.id} className={`rp-${z}`}>
            <div className="rp-name">{h.href ? <a href={h.href}><b>{h.ticker}</b></a> : <b>{h.ticker}</b>}<span className="rp-zone"><i aria-hidden="true">{z === 'ok' ? '●' : z === 'near' ? '▲' : z === 'guard' ? '■' : '○'}</i> {ZONE_TEXT[z]}</span></div>
            <div className="rp-track" role="img" aria-label={`${h.ticker}: ${x.toFixed(2)}% of equity, ${left.toFixed(2)}% headroom to the ${CAP}% cap. ${ZONE_TEXT[z]}.`}>
              <i className="rp-fill" style={{ width: `${Math.min(100, (x / CAP) * 100)}%` }} />
              <i className="rp-mark" style={{ left: `${(WATCH / CAP) * 100}%` }} /><i className="rp-mark g" style={{ left: `${(GUARD / CAP) * 100}%` }} />
            </div>
            <div className="rp-nums mono"><b>{x.toFixed(2)}%</b> <span>of {CAP}%</span><span>{left.toFixed(2)}% headroom</span>{!compact && <><span>{usd(h.value)}</span><span className="rp-st">{h.status.replace(/_/g, ' ')}</span></>}</div>
          </li>
        );
      })}</ul>
    </div>
  );
}

/** Where the capital sits right now: cash and each holding as a share of equity, in one bar plus a text list. */
export function CapitalMix({ equity, cash, holdings }: { equity: number | null; cash: number | null; holdings: Holding[] }) {
  if (!equity || cash == null) return null;
  const segs = [{ k: 'Cash', v: cash, cls: 'cash' }, ...[...holdings].filter(h => h.value && h.value > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).map((h, i) => ({ k: h.ticker, v: h.value as number, cls: `h${i % 4}` }))];
  const total = segs.reduce((s, x) => s + x.v, 0) || 1;
  return (
    <figure className="cmix">
      <div className="cm-bar" role="img" aria-label={`Capital mix: ${segs.map(s => `${s.k} ${((s.v / equity) * 100).toFixed(1)}%`).join(', ')}`}>{segs.map(s => <i key={s.k} className={s.cls} style={{ width: `${(s.v / total) * 100}%` }} title={`${s.k} ${((s.v / equity) * 100).toFixed(1)}%`} />)}</div>
      <figcaption className="mono">{segs.map(s => <span key={s.k}><i className={s.cls} />{s.k} {((s.v / equity) * 100).toFixed(1)}%</span>)}</figcaption>
    </figure>
  );
}
