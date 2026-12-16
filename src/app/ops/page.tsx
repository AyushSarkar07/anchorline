import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Stat, Usd, Pct, Table, LineChart, Pill, Status, Time, Bar } from '@/components/ui';
import { portfolioSummary, equityCurve, openPositionsLive, pilotSessions, holdingRemaining } from '@/lib/metrics';
import { defaultCalendar, fmtIST } from '@/lib/calendar';
import { jobStatus, integrations, recentErrors } from '@/lib/webdata';
import { getActivePolicy, FIXED_RULES } from '@/lib/policy';
import { validateAllocations } from '@/lib/families';
export const dynamic = 'force-dynamic';

export default async function Overview() {
  const { session, mode } = await requireRole('karthik');
  const db = await getDb(); const now = new Date();
  const [pf, curve, open, sessions, jobs, errs, pol] = await Promise.all([
    portfolioSummary(db, mode), equityCurve(db, mode), openPositionsLive(db, mode), pilotSessions(db, mode, now),
    jobStatus(db, mode), recentErrors(db, mode, 4), getActivePolicy(db, mode).catch(() => null),
  ]);
  const st = defaultCalendar.state(now); const ints = await integrations(db);
  const recent = await db.query<any>(`SELECT o.id, o.ticker, o.decision, o.score, o.status, e.headline, o.created_at FROM opportunities o JOIN news_events e ON e.id=o.event_id WHERE o.mode=$1 ORDER BY o.created_at DESC LIMIT 6`, [mode]);
  const missed = sessions.filter(s => s.state === 'missed');
  // "Night in review": counts over the latest 24 h of recorded activity (anchored on the newest record, stated in the sentence)
  const anchor = await db.one<any>(`SELECT GREATEST((SELECT MAX(created_at) FROM opportunities WHERE mode=$1), (SELECT MAX(COALESCE(exit_at, entry_at, created_at)) FROM trades WHERE mode=$1)) AS t`, [mode]);
  const nir = anchor?.t ? await (async () => { const to = new Date(anchor.t); const from = new Date(to.getTime() - 24 * 3600_000);
    const [o, t, c, e] = await Promise.all([
      db.query<any>(`SELECT decision, COUNT(*)::int n FROM opportunities WHERE mode=$1 AND created_at > $2 GROUP BY decision`, [mode, from]),
      db.one<any>(`SELECT COUNT(*) FILTER (WHERE entry_at > $2)::int AS opened FROM trades WHERE mode=$1`, [mode, from]),
      db.one<any>(`SELECT COUNT(*)::int AS closed FROM trades WHERE mode=$1 AND status='closed' AND exit_at > $2`, [mode, from]),
      db.one<any>(`SELECT COUNT(*)::int AS n FROM system_errors WHERE mode=$1 AND at > $2 AND severity='error'`, [mode, from])]);
    const n = (k: string) => o.find((x: any) => x.decision === k)?.n ?? 0;
    return { to, opened: t?.opened ?? 0, closed: c?.closed ?? 0, watch: n('WATCH'), reject: n('REJECT'), errors: e?.n ?? 0 }; })() : null;
  const ran = jobs.filter(j => j.ok > 0).length; const jobFailures = jobs.reduce((s, j) => s + j.failed, 0);
  const stale = mode === 'live' && !jobs.some(j => j.last_ok && now.getTime() - j.last_ok.getTime() < 15 * 60_000);
  return (
    <OpsShell path="/ops" mode={mode} session={session} title="Operations overview" sub={<>US market: <b>{st.state.toUpperCase()}</b>{st.session && <> · today {fmtIST(st.session.open)} → {fmtIST(st.session.close)}</>} · Policy v{pol?.version ?? 'n/a'}</>}>
      <p className="answer" aria-label="Night in review">{nir
        ? <>In the 24 hours to {fmtIST(nir.to)}: <b>{nir.opened}</b> position{nir.opened === 1 ? '' : 's'} opened, <b>{nir.closed}</b> closed, <b>{nir.watch}</b> opportunit{nir.watch === 1 ? 'y' : 'ies'} on watch, <b>{nir.reject}</b> rejected, <b>{nir.errors}</b> error{nir.errors === 1 ? '' : 's'}.</>
        : <>Nothing has been recorded yet: no opportunity has been evaluated and no order has been placed.</>}</p>
      {mode === 'live' && ints.some(i => !i.on) && (
        <div className="banner warn"><b>Integrations not configured. The system places no trades until they are set:</b>
          <ul style={{ margin: '6px 0 0 18px' }}>{ints.filter(i => !i.on).map(i => <li key={i.key}>{i.label}: {i.fix}</li>)}</ul></div>
      )}
      {mode === 'live' && (await validateAllocations(db)).placeholder && <div className="banner info">Family allocations are still equal-share placeholders. <a href="/ops/families">Enter the real percentages</a> (the 14 family views show them as illustrative until then).</div>}
      {stale && <div className="banner err"><b>Automation is not running.</b> No scheduled workflow has completed in the last 15 minutes. Start or inspect the worker process.</div>}
      {missed.length > 0 && <div className="banner info"><b>Disclosure:</b> pilot session{missed.length > 1 ? 's' : ''} <b>{missed.map(m => m.date).join(', ')}</b> ended before this system began operating. They were not backfilled and no trades were invented for them.</div>}
      {!pf.has_data && <div className="banner info">No broker snapshot recorded yet. Portfolio figures appear after the first snapshot taken while the US market is open.</div>}

      <h2>Portfolio</h2>
      <div className="grid g4">
        <Stat label="Starting capital"><Usd v={pf.starting_capital} d={0} /></Stat>
        <Stat label="Current equity" note={pf.as_of ? <>as of <Time d={pf.as_of} /></> : 'no snapshot'}><Usd v={pf.equity} /></Stat>
        <Stat label="Available cash" note="never negative; no margin"><Usd v={pf.cash} /></Stat>
        <Stat label="Invested" note="Σ position market value"><Usd v={pf.invested} /></Stat>
        <Stat label="Realised P&L" note={`${pf.completed_trades} closed trade${pf.completed_trades === 1 ? '' : 's'}`}><Usd v={pf.realised_pnl} signed /></Stat>
        <Stat label="Unrealised P&L" note={`${pf.open_positions} open position${pf.open_positions === 1 ? '' : 's'}`}><Usd v={pf.unrealised_pnl} signed /></Stat>
        <Stat label="Total return" note="(equity − $100,000) ÷ $100,000"><Pct v={pf.total_return_pct} /></Stat>
        <Stat label="Completed trades" note={`target ${pf.target_trades} · never forced`}>
          <span className="num">{pf.completed_trades}</span> <span className="muted" style={{ fontSize: 14 }}>/ {pf.target_trades}</span>
          <div style={{ marginTop: 6 }}><Bar pct={(pf.completed_trades / pf.target_trades) * 100} kind="good" /></div>
        </Stat>
      </div>

      <h2>Equity curve</h2>
      <LineChart title={`Portfolio equity, ${mode === 'demo' ? 'DEMO replay' : 'live paper account'} (${curve.length} snapshots)`} xLabel="Snapshot time (IST)" yLabel="Equity (USD)"
        points={curve.map(c => ({ x: new Date(c.at), y: Number(c.equity) }))} baseline={{ y: FIXED_RULES.STARTING_CAPITAL, label: 'Starting capital $100,000' }} fmt={v => '$' + Math.round(v).toLocaleString()} />

      <h2>Open positions</h2>
      <Table head={['Ticker', 'Entered', 'Qty', 'Entry', 'Last', 'Market value', 'Unrealised', 'Exposure', 'Forced exit', 'Status']} right={[2, 3, 4, 5, 6, 7]} empty="No open positions."
        rows={open.map(t => [
          <a key="a" href={`/ops/ledger/${t.opportunity_id}`}><b>{t.ticker}</b></a>, <Time key="b" d={t.entry_at} />, <span className="num" key="c">{Number(t.entry_qty)}</span>,
          <Usd key="d" v={Number(t.entry_price)} />, <Usd key="e" v={t.current_price} />, <Usd key="f" v={t.market_value} />, <Usd key="g" v={t.unrealised_pnl} signed />,
          <Pct key="h" v={t.exposure_pct} signed={false} />, holdingRemaining(t.deadline_at, now).label, <Status key="s" s={t.status} />,
        ])} />

      <h2>Latest decisions</h2>
      <Table head={['When', 'Ticker', 'News', 'Decision', 'Score', 'Status']} right={[4]} empty="No opportunities evaluated yet. Rejected and watched items appear here too."
        rows={recent.map((r: any) => [<Time key="t" d={r.created_at} />, <b key="k">{r.ticker}</b>, <a key="h" href={`/ops/ledger/${r.id}`}>{r.headline}</a>, <Status key="d" s={r.decision} />, <span className="num" key="s">{Number(r.score).toFixed(3)}</span>, <Status key="st" s={r.status} />])} />

      <h2>Automation</h2>
      <div className="grid g2">
        <div>
          <p>{mode === 'demo' ? 'The demo replay is script-driven; the scheduler is not used.' : <><b>{ran} of {jobs.length}</b> scheduled workflows have run at least once; <b className={jobFailures ? 'neg' : ''}>{jobFailures}</b> run{jobFailures === 1 ? '' : 's'} failed.</>}</p>
          <details open={mode === 'live' && (jobFailures > 0 || ran < jobs.length)}><summary style={{ cursor: 'pointer', minHeight: 32 }}>Workflow detail</summary>
            <Table head={['Workflow', 'Last success', 'OK', 'Failed']} right={[2, 3]} empty="No workflows." tools={false} name="Workflows"
              rows={jobs.map(j => [j.label, j.last_ok ? <Time key="a" d={j.last_ok} /> : <span key="b" className="muted">{mode === 'demo' ? 'n/a (replay)' : 'never'}</span>, <span className="num" key="c">{j.ok}</span>, <span key="d" className={`num ${j.failed ? 'neg' : ''}`}>{j.failed}</span>])} /></details>
        </div>
        <div>
          <h3>Fixed pilot rules (cannot be changed by e-mail)</h3>
          <ul><li>Paper trading only, never a live endpoint</li><li>Max {FIXED_RULES.MAX_STOCK_PCT}% of equity in any one stock</li><li>Every position sold within {FIXED_RULES.MAX_HOLD_TRADING_DAYS} trading days</li><li>Cash never negative; no margin</li></ul>
          <h3 style={{ marginTop: 14 }}>Latest errors</h3>
          {errs.length ? <ul>{errs.map((e: any, i: number) => <li key={i}><Pill kind={e.severity === 'warn' ? 'mid' : 'bad'}>{e.severity}</Pill> {e.component}: {String(e.message).slice(0, 110)}</li>)}</ul> : <div className="muted">No errors recorded.</div>}
        </div>
      </div>
    </OpsShell>
  );
}
