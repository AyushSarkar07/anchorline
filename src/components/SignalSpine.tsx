import React from 'react';
import { fmtIST } from '@/lib/calendar';
import { spineSummary, type Stage, type StageState } from '@/lib/spine';

const STATE_WORD: Record<StageState, string> = { done: 'complete', active: 'in progress', pending: 'waiting', declined: 'declined', failed: 'stopped', na: 'not reached' };

/** One node. The SHAPE says the state (disc, ring with core, dashed ring, diamond, ringed cross, dot); colour only reinforces it. */
export function Node({ state, size = 18 }: { state: StageState; size?: number }) {
  const c = size / 2;
  return (
    <svg className={`sp-node ${state}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
      {state === 'done' && <circle cx={c} cy={c} r={c - 3} className="fill" />}
      {state === 'active' && <><circle cx={c} cy={c} r={c - 2.5} className="ring" fill="none" strokeWidth="1.6" /><circle cx={c} cy={c} r={c - 6} className="fill pulse" /></>}
      {state === 'pending' && <circle cx={c} cy={c} r={c - 3} className="ring" fill="none" strokeWidth="1.5" strokeDasharray="2.4 2.4" />}
      {state === 'declined' && <rect x={c - (c - 4)} y={c - (c - 4)} width={(c - 4) * 2} height={(c - 4) * 2} transform={`rotate(45 ${c} ${c})`} className="ring" fill="none" strokeWidth="1.6" />}
      {state === 'failed' && <><circle cx={c} cy={c} r={c - 2.5} className="ring" fill="none" strokeWidth="1.6" /><path d={`M${c - 3} ${c - 3}L${c + 3} ${c + 3}M${c + 3} ${c - 3}L${c - 3} ${c + 3}`} className="ring" strokeWidth="1.6" strokeLinecap="round" /></>}
      {state === 'na' && <circle cx={c} cy={c} r="1.8" className="fill" />}
    </svg>
  );
}

/** Vertical spine with time markers: the full evidence path of one decision. */
export function SignalSpine({ stages, title = 'Signal path', narrow = false }: { stages: Stage[]; title?: string; narrow?: boolean }) {
  return (
    <section className={`spine ${narrow ? 'narrow' : ''}`} aria-label={title}>
      <p className="sr-only">{spineSummary(stages)}</p>
      <ol>{stages.map((s, i) => (
        <li key={s.key} className={`st-${s.state}`}>
          {!narrow && <time className="when" dateTime={s.at ? s.at.toISOString() : undefined}>{s.at ? fmtIST(s.at) : ''}</time>}
          <span className="rail" aria-hidden="true">{i > 0 && <i className={`seg ${stages[i - 1].state === 'done' && (s.state === 'done' || s.state === 'active') ? 'solid' : ''}`} />}<Node state={s.state} /></span>
          <span className="body"><span className="hd"><b>{s.label}</b><span className="word">{STATE_WORD[s.state]}</span></span><span className="det">{s.detail}</span>{narrow && s.at && <time className="when-n" dateTime={s.at.toISOString()}>{fmtIST(s.at)}</time>}</span>
        </li>
      ))}</ol>
    </section>
  );
}

/** Nine small nodes in a row: where an opportunity stands, at a glance, inside a feed. */
export function MiniSpine({ stages }: { stages: Stage[] }) {
  return (
    <span className="mini-spine" role="img" aria-label={spineSummary(stages)} title={spineSummary(stages)}>
      {stages.map((s, i) => <React.Fragment key={s.key}>{i > 0 && <i className={`seg ${stages[i - 1].state === 'done' && (s.state === 'done' || s.state === 'active') ? 'solid' : ''}`} />}<Node state={s.state} size={14} /></React.Fragment>)}
    </span>
  );
}
