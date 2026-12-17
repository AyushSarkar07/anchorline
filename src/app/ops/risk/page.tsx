import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Time, Pct, Bar, Stat, Usd, Pill } from '@/components/ui';
import { portfolioSummary, openPositionsLive, holdingRemaining } from '@/lib/metrics';
import { FIXED_RULES, getActivePolicy } from '@/lib/policy';
import { jobStatus, integrations } from '@/lib/webdata';
import { validateAllocations } from '@/lib/families';
import { complianceProof } from '@/lib/compliance';
import { RiskPerimeter, CapitalMix, zoneOf } from '@/components/RiskPerimeter';
import { recentErrors } from '@/lib/webdata';
import { splitChecks, humanDetail } from '@/lib/checks';
export const dynamic = 'force-dynamic';

export default async function Risk() {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const db = await getDb(); const now = new Date();
  const proof = await complianceProof(db, mode, now);
  const [pf, open, pol, jobs, alloc] = await Promise.all([portfolioSummary(db, mode), openPositionsLive(db, mode), getActivePolicy(db, mode).catch(() => null), jobStatus(db, mode), validateAllocations(db)]);
  const blocked = await db.query<any>(`SELECT o.id, o.ticker, o.created_at, o.risk_result, e.headline FROM opportunities o JOIN news_events e ON e.id=o.event_id WHERE o.mode=$1 AND o.risk_result IS NOT NULL AND (o.risk_result ->> 'approved') = 'false' ORDER BY o.created_at DESC LIMIT 20`, [mode]);
  const soon = open.filter(t => t.deadline_at && new Date(t.deadline_at).getTime() - now.getTime() < 36 * 3600_000);
  const ints = await integrations(db);
  const holdings = open.map(t => ({ id: t.id, ticker: t.ticker, exposure: t.exposure_pct, value: t.market_value, status: t.status, href: `/ops/ledger/${t.opportunity_id}` }));
  const errs = await recentErrors(db, mode, 6);
  const cashPct = pf.equity ? (Number(pf.cash) / pf.equity) * 100 : null;
  const maxExp = pf.max_exposure_pct ?? 0;
  return (
    <OpsShell path="/ops/risk" mode={mode} session={session} title="Risk Monitor" sub="Deterministic risk engine · independent of the LLM · fails closed">
      <section className="ctrl-room light" aria-labelledby="cr-h">
        <div className="cr-head">
          <div><h2 id="cr-h">Single-stock exposure</h2><p className="muted">Each holding on its own 0 to {FIXED_RULES.MAX_STOCK_PCT}% track. The dashed mark is 7.5% (watch), the solid mark 9.5% (the system sells above it), the end is the hard cap.</p></div>
          <dl className="cr-facts">
            <div><dt>Hard cap</dt><dd className="mono">{FIXED_RULES.MAX_STOCK_PCT}%</dd></div>
            <div><dt>Largest now</dt><dd className="mono">{pf.max_exposure_pct != null ? pf.max_exposure_pct.toFixed(2) + '%' : 'none'}</dd></div>
            <div><dt>Cash</dt><dd className="mono">{pf.cash != null ? '$' + Math.round(Number(pf.cash)).toLocaleString('en-US') : 'n/a'}</dd><dd className="n">{cashPct != null ? cashPct.toFixed(1) + '% of equity' : ''}</dd></div>
            <div><dt>Open positions</dt><dd className="mono">{pf.open_positions}</dd><dd className="n">max {pol?.config.max_open_positions ?? 'n/a'}</dd></div>
            <div><dt>Exits inside 36 h</dt><dd className={`mono ${soon.length ? 'warn' : ''}`}>{soon.length}</dd></div>
          </dl>
        </div>
        <RiskPerimeter holdings={holdings} />
        <h3 className="cr-sub">Where the capital sits</h3>
        <CapitalMix equity={pf.equity} cash={pf.cash != null ? Number(pf.cash) : null} holdings={holdings} />
        {holdings.some(h => zoneOf(h.exposure) !== 'ok') && <p className="cr-note" role="status"><b>Attention:</b> {holdings.filter(h => zoneOf(h.exposure) !== 'ok').map(h => `${h.ticker} is ${h.exposure?.toFixed(2)}% of equity`).join('; ')}. The system sells any position above 9.5%.</p>}
      </section>
      {alloc.placeholder && <div className="banner warn" role="alert"><b>Family allocations are ILLUSTRATIVE.</b> Actual client ownership percentages have not been supplied, so all 14 family dashboards show an equal 1/14 share and say so. {session.role === 'karthik' ? <><a href="/ops/families">Open the allocation manager</a> to enter and verify the real percentages.</> : 'Real percentages are entered by Karthik.'}</div>}
      <h2>Compliance proof</h2>
      <p className="muted">Each fixed rule re-derived from the stored broker snapshots, orders and trades, with the worst value ever recorded. {proof.passing} of {proof.checks.length} hold across {proof.snapshots} snapshots.</p>
      <Table head={['Rule', 'Holds', 'Now', 'Worst ever']} empty="No records yet." name="compliance-proof" tools={false}
        rows={proof.checks.map(c => [<span key="a"><b>{c.label}</b><br /><span className="muted">{c.rule}</span></span>, <Pill key="b" kind={c.ok ? 'ok' : 'bad'}>{c.ok ? 'holds' : 'BREACH'}</Pill>, c.now, c.ever])} />
      <h2>Positions approaching their mandatory exit</h2>
      <Table head={['Ticker', 'Entered', 'Deadline (3rd trading day close)', 'Remaining', 'Status']} empty="No position is within 36 hours of its deadline."
        rows={soon.map(t => [<b key="a">{t.ticker}</b>, <Time key="b" d={t.entry_at} />, <Time key="c" d={t.deadline_at} />, holdingRemaining(t.deadline_at, now).label, <Pill key="d" kind={t.status === 'closing' ? 'mid' : 'info'}>{t.status}</Pill>])} />
      <h2>Opportunities stopped by risk checks</h2>
      <Table head={['When', 'Ticker', 'News', 'Failed checks']} empty="No eligible opportunity has been blocked by the risk engine."
        rows={blocked.map((b: any) => [<Time key="a" d={b.created_at} />, <b key="b">{b.ticker}</b>, <a key="c" href={`/ops/ledger/${b.id}`}>{b.headline}</a>, splitChecks(b.risk_result.checks).blocking.map(c => `${c.name.replace(/_/g, ' ')}: ${humanDetail(c.detail)}`).join(' · ')])} />
      <h2>Rules in force</h2>
      <div className="grid g2">
        <div className="card"><h3>Fixed (code constants)</h3><ul><li>Paper account only; endpoint hard-wired to paper-api.alpaca.markets; fail closed if not a verified PA account</li><li>Max {FIXED_RULES.MAX_STOCK_PCT}% of current equity in one stock (checked on market value, with a 0.5% price buffer)</li><li>Exit by the close of trading day 3 after entry day 1 (calendar-aware)</li><li>Cash ≥ $0; pending orders reserve cash; no margin</li></ul></div>
        <div className="card"><h3>Configurable policy v{pol?.version ?? 'n/a'}</h3>{pol ? <ul><li>Target allocation {pol.config.target_allocation_pct}% / trade (buffer under the 10% cap)</li><li>Entry score ≥ {pol.config.min_score} · watch ≥ {pol.config.watch_score}</li><li>Max {pol.config.max_open_positions} open positions · {pol.config.max_new_trades_per_day} new trades/day</li><li>Cash reserve {pol.config.cash_reserve_pct}% · exit window {pol.config.exit_start_minutes_before_close} min before close</li><li>Take-profit {pol.config.take_profit_pct}% · stop-loss {pol.config.stop_loss_pct}%</li><li>Trading {pol.config.trading_enabled ? 'ENABLED' : 'DISABLED'}</li></ul> : <span className="muted">No policy yet.</span>}</div>
      </div>
      <h2>Operational exceptions</h2>
      <Table head={['When', 'Component', 'Severity', 'Message']} empty="No operational exceptions recorded." tools={false}
        rows={errs.map((e: any) => [<Time key="a" d={e.at} />, <code key="b">{e.component}</code>, <Pill key="c" kind={e.severity === 'error' ? 'bad' : 'mid'}>{e.severity}</Pill>, String(e.message).slice(0, 140)])} />
      <h2>System health</h2>
      <ul>
        {ints.map(i => <li key={i.key}><Pill kind={i.on ? 'ok' : 'bad'}>{i.on ? 'configured' : 'missing'}</Pill> {i.label}{!i.on && <span className="muted">: {i.fix}</span>}</li>)}
        <li><Pill kind={jobs.some(j => j.failed) ? 'mid' : 'ok'}>{jobs.reduce((s, j) => s + j.failed, 0)} failed runs</Pill> across scheduled workflows</li>
        <li><Pill kind={alloc.ok && !alloc.placeholder ? 'ok' : 'mid'}>families</Pill> {alloc.message} {session.role === 'karthik' && <a href="/ops/families">{alloc.placeholder ? 'Enter real allocations' : 'Review allocations'}</a>}</li>
      </ul>
    </OpsShell>
  );
}
