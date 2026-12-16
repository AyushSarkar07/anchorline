import React from 'react';
import { headers } from 'next/headers';
import type { Mode } from '@/lib/types';
import type { Session } from '@/lib/auth';
import { RefreshButton } from './RefreshButton';

const NAV = [
  ['/ops', 'Overview'], ['/ops/ledger', 'Decision Ledger'], ['/ops/portfolio', 'Portfolio'], ['/ops/sources', 'Source Intelligence'],
  ['/ops/risk', 'Risk Monitor'], ['/ops/costs', 'Operating Costs'], ['/ops/emails', 'Emails & Policy'], ['/ops/activity', 'System Activity'],
] as const;

export function DemoBanner({ mode }: { mode: Mode }) {
  if (mode !== 'demo') return null;
  return <div className="watermark" aria-hidden="true">DEMO</div>;
}

/** Quiet, non-red label next to the page title: says what the data is without a full-width alarm bar. */
export function DemoTag({ mode }: { mode: Mode }) {
  if (mode !== 'demo') return null;
  return <span className="demo-tag" title="Simulated broker, simulated LLM, fixture news. Never counted toward the 20 live trades.">Demo replay · not the live pilot</span>;
}

export async function OpsShell({ path, mode, session, title, sub, children }: { path: string; mode: Mode; session: Session; title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  void (await headers());
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <DemoBanner mode={mode} />
      <div className="shell">
        <aside className="side">
          <div className="brand"><span className="anchor">⚓</span>ANCHORLINE</div>
          <div className="tag">The Signal Ledger</div>
          <nav className="nav" aria-label="Main">{NAV.filter(([href]) => session.role !== 'viewer' || !['/ops/emails', '/ops/activity'].includes(href)).map(([href, label]) => { const on = path === href || (href !== '/ops' && path.startsWith(href)); return <a key={href} href={href} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}>{label}</a>; })}</nav>
          <div className="foot">
            {mode === 'demo' && <div>Environment: <b>DEMO replay</b></div>}
            {!session.demoOnly && process.env.DEMO_ACCESS === '1' && <div><a href={`/mode?set=${mode === 'demo' ? 'live' : 'demo'}&next=${path}`}>Switch to {mode === 'demo' ? 'live data' : 'demo replay'}</a></div>}
            {(session.role === 'viewer' || session.role === 'auditor') && <div>Read-only</div>}
            <div><a href="/owner">Owner dashboard</a></div>
            {(session.role === 'viewer' || session.role === 'auditor') && <div><a href="/family">Family dashboard</a></div>}
            <div><a href="/logout">{session.role === 'viewer' || session.role === 'auditor' ? 'Exit' : 'Sign out'}</a></div>
          </div>
        </aside>
        <main className="main" id="main">
          <div className="topbar"><div><h1>{title} <DemoTag mode={mode} /></h1>{sub && <div className="sub">{sub}</div>}</div><div className="actions"><span className="muted" style={{ fontSize: 12 }}>All times IST · US session 8:00 PM – 2:30 AM IST</span><RefreshButton /></div></div>
          {children}
        </main>
      </div>
    </>
  );
}
