import React from 'react';
import { headers } from 'next/headers';
import type { Mode } from '@/lib/types';
import type { Session } from '@/lib/auth';
import { RefreshButton } from './RefreshButton';
import { Clocks } from './Clocks';
import { getDb } from '@/lib/db';
import { defaultCalendar } from '@/lib/calendar';
import { nextMarketMoment } from '@/lib/landing';
import { Countdown } from './Countdown';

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

/** Automation health from the job records: last completed cycle, and whether a workflow is running this moment. Never fabricated; omitted if the records cannot be read in time. */
async function automation(mode: Mode) {
  try {
    const db = await Promise.race([getDb(), new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout')), 1500))]);
    const like = mode === 'demo' ? `slot LIKE 'demo-%'` : `slot NOT LIKE 'demo-%'`;
    const r = await Promise.race([db.one<any>(`SELECT MAX(finished_at) FILTER (WHERE status='ok') AS last_ok, COUNT(*) FILTER (WHERE status='running' AND started_at > now() - interval '10 minutes')::int AS running, COUNT(*) FILTER (WHERE status='failed' AND started_at > now() - interval '24 hours')::int AS failed24 FROM job_runs WHERE ${like}`), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))]);
    const ageMin = r?.last_ok ? Math.round((Date.now() - new Date(r.last_ok).getTime()) / 60000) : null;
    return { ageMin, running: Number(r?.running ?? 0), failed24: Number(r?.failed24 ?? 0) };
  } catch { return null; }
}

export async function OpsShell({ path, mode, session, title, sub, children }: { path: string; mode: Mode; session: Session; title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  void (await headers());
  const now = new Date(); const st = defaultCalendar.state(now); const mm = nextMarketMoment(now); const auto = await automation(mode);
  const healthy = auto?.ageMin != null && auto.ageMin <= 15;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <DemoBanner mode={mode} />
      <div className="shell">
        <aside className="side dark">
          <div className="brand"><span className="anchor">⚓</span>ANCHORLINE</div>
          <div className="tag">The Signal Observatory</div>
          <nav className="nav" aria-label="Main">{NAV.filter(([href]) => session.role !== 'viewer' || !['/ops/emails', '/ops/activity'].includes(href)).map(([href, label], i) => { const on = path === href || (href !== '/ops' && path.startsWith(href)); return <a key={href} href={href} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}><span className="ix">{String(i + 1).padStart(2, '0')}</span>{label}</a>; })}</nav>
          <div className="foot">
            {mode === 'demo' && <div>Environment: <b>DEMO replay</b></div>}
            {!session.demoOnly && process.env.DEMO_ACCESS === '1' && <div><a href={`/mode?set=${mode === 'demo' ? 'live' : 'demo'}&next=${path}`}>Switch to {mode === 'demo' ? 'live data' : 'demo replay'}</a></div>}
            <div><a href="/owner">Owner dashboard</a></div>
            {(session.role === 'viewer' || session.role === 'auditor') && <div><a href="/family">Family dashboard</a></div>}
            <div><a href="/logout">{session.role === 'viewer' || session.role === 'auditor' ? 'Exit' : 'Sign out'}</a></div>
          </div>
        </aside>
        <main className="main" id="main">
          <div className="instrument-bar" role="region" aria-label="Market and system status">
            <Clocks serverNow={now.toISOString()} />
            <span className={`session ${st.state}`} title={st.session ? `Session ${st.session.open.toISOString()} to ${st.session.close.toISOString()}` : 'No session today'}><i className="dot" aria-hidden="true" />US market {st.state === 'open' ? 'open' : st.state === 'pre' ? 'pre-open' : 'closed'} · <Countdown label={mm.label.replace('US market ', '')} at={mm.at} serverNow={now.toISOString()} /></span>
            {auto && <span className={`health ${healthy ? 'ok' : 'warn'}`}><i className={`dot ${auto.running ? 'run' : ''}`} aria-hidden="true" />Automation {healthy ? 'healthy' : 'quiet'} · last cycle {auto.ageMin === 0 ? 'under a minute' : `${auto.ageMin} min`} ago{auto.running ? ' · running now' : ''}{auto.failed24 > 0 && <> · {auto.failed24} failed run{auto.failed24 === 1 ? '' : 's'} in 24 h <a href="/ops/activity?k=errors">see why</a></>}</span>}
            <span className="grow" /><RefreshButton /><a className="tutorial-link" href="/tutorial">Tutorial</a>
          </div>
          <div className="topbar"><div><h1>{title} <DemoTag mode={mode} /></h1>{sub && <div className="sub">{sub}</div>}</div></div>
          {children}
        </main>
      </div>
    </>
  );
}
