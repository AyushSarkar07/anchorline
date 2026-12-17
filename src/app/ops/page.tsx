import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Usd, Pct, Table, Pill, Status, Time } from '@/components/ui';
import { MarketPulse } from '@/components/MarketPulse';
import { MiniSpine } from '@/components/SignalSpine';
import { RiskPerimeter, CapitalMix } from '@/components/RiskPerimeter';
import { SignalNetwork } from '@/components/SignalNetwork';
import { portfolioSummary, equityCurve, openPositionsLive, holdingRemaining } from '@/lib/metrics';
import { fmtIST, etDate } from '@/lib/calendar';
import { jobStatus, integrations } from '@/lib/webdata';
import { getActivePolicy, FIXED_RULES } from '@/lib/policy';
import { validateAllocations } from '@/lib/families';
import { loadFeed } from '@/lib/feed';
import { listCost } from '@/lib/costs';
export const dynamic = 'force-dynamic';

export default async function Overview() {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const db = await getDb(); const now = new Date();
  const [pf, curve, open, jobs, pol, feed, alloc, ints] = await Promise.all([
    portfolioSummary(db, mode), equityCurve(db, mode), openPositionsLive(db, mode), jobStatus(db, mode), getActivePolicy(db, mode).catch(() => null),
    loadFeed(db, mode, { limit: 7 }), validateAllocations(db), integrations(db),
  ]);
  const tradeRows = await db.query<any>(`SELECT ticker, entry_at, exit_at, realised_pnl, return_pct FROM trades WHERE mode=$1 AND entry_at IS NOT NULL ORDER BY entry_at`, [mode]);
  const pulseTrades = tradeRows.map((t: any) => ({ ticker: t.ticker, entryAt: new Date(t.entry_at).getTime(), exitAt: t.exit_at ? new Date(t.exit_at).getTime() : null, pnl: t.realised_pnl != null ? Number(t.realised_pnl) : null, returnPct: t.return_pct != null ? Number(t.return_pct) : null }));
  const events = tradeRows
    .flatMap((t: any) => [{ t: new Date(t.entry_at).getTime(), kind: 'entry' as const, ticker: t.ticker, pnl: null }, ...(t.exit_at ? [{ t: new Date(t.exit_at).getTime(), kind: 'exit' as const, ticker: t.ticker, pnl: t.realised_pnl != null ? Number(t.realised_pnl) : null }] : [])]);
  const today = etDate(now);
  const costToday = await db.one<any>(`SELECT COALESCE(SUM(amount),0) AS billed FROM cost_records WHERE mode=$1 AND day=$2`, [mode, today]);
  const tok = await db.one<any>(`SELECT COALESCE(SUM((usage->>'input_tokens')::numeric),0) AS tin, COALESCE(SUM((usage->>'output_tokens')::numeric),0) AS tout, COUNT(*)::int AS n FROM analyses WHERE mode=$1 AND simulated=FALSE AND (created_at AT TIME ZONE 'America/New_York')::date=$2::date`, [mode, today]);
  const listToday = listCost(Number(tok?.tin ?? 0), Number(tok?.tout ?? 0));
  const anchor = await db.one<any>(`SELECT GREATEST((SELECT MAX(created_at) FROM opportunities WHERE mode=$1), (SELECT MAX(COALESCE(exit_at, entry_at, created_at)) FROM trades WHERE mode=$1)) AS t`, [mode]);
  const nir = anchor?.t ? await (async () => { const to = new Date(anchor.t); const from = new Date(to.getTime() - 24 * 3600_000);
    const [o, t, c] = await Promise.all([
      db.query<any>(`SELECT decision, COUNT(*)::int n FROM opportunities WHERE mode=$1 AND created_at > $2 GROUP BY decision`, [mode, from]),
      db.one<any>(`SELECT COUNT(*) FILTER (WHERE entry_at > $2)::int AS opened FROM trades WHERE mode=$1`, [mode, from]),
      db.one<any>(`SELECT COUNT(*)::int AS closed FROM trades WHERE mode=$1 AND status='closed' AND exit_at > $2`, [mode, from])]);
    const n = (k: string) => o.find((x: any) => x.decision === k)?.n ?? 0;
    return { to, opened: t?.opened ?? 0, closed: c?.closed ?? 0, watch: n('WATCH'), reject: n('REJECT'), trade: n('TRADE') }; })() : null;
  const stale = mode === 'live' && !jobs.some(j => j.last_ok && now.getTime() - j.last_ok.getTime() < 15 * 60_000);
  const failures = jobs.reduce((s, j) => s + j.failed, 0); const ok = jobs.reduce((s, j) => s + j.ok, 0);
  const holdings = open.map(t => ({ id: t.id, ticker: t.ticker, exposure: t.exposure_pct, value: t.market_value, status: t.status, href: `/ops/ledger/${t.opportunity_id}` }));
  const ret = pf.total_return_pct; const gain = pf.equity != null ? pf.equity - pf.starting_capital : null;
  return (
    <OpsShell path="/ops" mode={mode} session={session} title="Operations overview" sub={nir
      ? <>In the 24 hours to {fmtIST(nir.to)}, the system read <b>{nir.trade + nir.watch + nir.reject}</b> opportunities, opened <b>{nir.opened}</b> position{nir.opened === 1 ? '' : 's'} and closed <b>{nir.closed}</b>. Policy v{pol?.version ?? 'n/a'}.</>
      : <>Nothing has been recorded yet: no opportunity has been evaluated and no order placed.</>}>
      {mode === 'live' && ints.some(i => !i.on) && <div className="banner warn"><b>Integrations not configured. The system places no trades until they are set:</b><ul style={{ margin: '6px 0 0 18px' }}>{ints.filter(i => !i.on).map(i => <li key={i.key}>{i.label}: {i.fix}</li>)}</ul></div>}
      {stale && <div className="banner err"><b>Automation is not running.</b> No scheduled workflow has completed in the last 15 minutes.</div>}
      {!pf.has_data && <div className="banner info">No broker snapshot recorded yet. Portfolio figures appear after the first snapshot taken while the US market is open.</div>}

      <section className="hero dark" aria-label="Portfolio">
        <SignalNetwork className="hero-art" />
        <div className="hero-top">
          <div>
            <p className="eyebrow-d">Portfolio value · paper account</p>
            <div className="big" aria-label={`Current equity ${pf.equity != null ? Math.round(pf.equity).toLocaleString('en-US') : 'not available'} dollars`}>{pf.equity != null ? <>${Math.floor(pf.equity).toLocaleString('en-US')}<small>.{(pf.equity % 1).toFixed(2).slice(2)}</small></> : <span className="muted-d">No snapshot yet</span>}</div>
            {ret != null && <p className={`delta ${ret > 0 ? 'up' : ret < 0 ? 'down' : ''}`}><span aria-hidden="true">{ret > 0 ? '▲' : ret < 0 ? '▼' : '■'}</span> {gain != null && <>{gain >= 0 ? '+' : '−'}${Math.abs(gain).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · </>}{ret >= 0 ? '+' : ''}{ret.toFixed(2)}% against the ${pf.starting_capital.toLocaleString('en-US')} start</p>}
          </div>
          <dl className="ledger-metrics">
            <div><dt>Initial equity</dt><dd><Usd v={pf.starting_capital} d={0} /></dd></div>
            <div><dt>Realised P&amp;L</dt><dd><Usd v={pf.realised_pnl} signed /></dd><dd className="n">{pf.completed_trades} closed</dd></div>
            <div><dt>Unrealised P&amp;L</dt><dd><Usd v={pf.unrealised_pnl} signed /></dd><dd className="n">{pf.open_positions} open</dd></div>
            <div><dt>Available cash</dt><dd><Usd v={pf.cash} /></dd><dd className="n">never negative</dd></div>
            <div><dt>Completed trades</dt><dd><span className="num">{pf.completed_trades}</span><span className="of"> of {pf.target_trades}</span></dd><dd className="n">never forced</dd></div>
          </dl>
        </div>
        <MarketPulse trades={pulseTrades} points={curve.map(c => ({ t: new Date(c.at).getTime(), v: Number(c.equity) }))} events={events} initial={FIXED_RULES.STARTING_CAPITAL}
          source={`${mode === 'demo' ? 'DEMO replay' : 'Alpaca paper account'}, read into portfolio snapshots by the reconcile job`} />
        <CapitalMix equity={pf.equity} cash={pf.cash != null ? Number(pf.cash) : null} holdings={holdings} />
      </section>

      <div className="split">
        <section aria-labelledby="feed-h">
          <h2 id="feed-h">Signal feed</h2>
          <p className="muted lede2">The latest opportunities, newest first. Each line shows where its signal path stands. <a href="/ops/ledger">Open the full ledger</a></p>
          {feed.length === 0 ? <div className="empty">No opportunities evaluated yet. Rejected and watched items appear here too.</div> : (
            <ol className="feed">{feed.map(f => (
              <li key={f.id}>
                <div className="f-top"><b className="mono">{f.ticker}</b><Status s={f.decision} /><time className="mono muted">{fmtIST(f.createdAt)}</time></div>
                <a className="f-head" href={`/ops/ledger/${f.id}`}>{f.headline}</a>
                <div className="f-foot"><MiniSpine stages={f.stages} /><span className="muted">{f.source}{f.sourceTrust != null && <> · trust {f.sourceTrust.toFixed(2)}</>}</span></div>
              </li>))}</ol>)}
        </section>
        <aside aria-label="Risk and operations">
          <h2>Risk perimeter</h2>
          <RiskPerimeter holdings={holdings} compact />
          <p className="muted small"><a href="/ops/risk">Open the risk control room</a></p>
          <h2>Operations</h2>
          <dl className="ops-list">
            <div><dt>Automation</dt><dd>{stale ? 'Not running' : 'Running'} · {ok} completed runs, {failures} failed</dd></div>
            <div><dt>Model cost today</dt><dd><Usd v={Number(costToday?.billed ?? 0)} /> billed · <Usd v={listToday} /> at list price <span className="muted">({tok?.n ?? 0} analyses)</span></dd></div>
            <div><dt>Family allocations</dt><dd>{alloc.verified ? 'Verified' : alloc.placeholder ? 'Illustrative placeholder' : 'Recorded, awaiting confirmation'} · v{alloc.version}</dd></div>
          </dl>
          <p className="muted small"><a href="/ops/costs">Operating costs</a> · <a href="/ops/activity">System activity</a></p>
        </aside>
      </div>

      <h2>Open positions</h2>
      <Table head={['Ticker', 'Entered', 'Qty', 'Entry', 'Last', 'Market value', 'Unrealised', 'Exposure', 'Forced exit', 'Status']} right={[2, 3, 4, 5, 6, 7]} empty="No open positions."
        rows={open.map(t => [
          <a key="a" href={`/ops/ledger/${t.opportunity_id}`}><b>{t.ticker}</b></a>, <Time key="b" d={t.entry_at} />, <span className="num" key="c">{Number(t.entry_qty)}</span>,
          <Usd key="d" v={Number(t.entry_price)} />, <Usd key="e" v={t.current_price} />, <Usd key="f" v={t.market_value} />, <Usd key="g" v={t.unrealised_pnl} signed />,
          <Pct key="h" v={t.exposure_pct} signed={false} />, holdingRemaining(t.deadline_at, now).label, <Status key="s" s={t.status} />,
        ])} />
    </OpsShell>
  );
}
