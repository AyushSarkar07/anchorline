import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { DemoBanner, DemoTag } from '@/components/Shell';
import { Stat, Usd, Pct, LineChart, Table, Pill, Bar } from '@/components/ui';
import { portfolioSummary, equityCurve, openPositionsLive } from '@/lib/metrics';
import { FIXED_RULES } from '@/lib/policy';
import { jobStatus, integrations } from '@/lib/webdata';
import { defaultCalendar, fmtIST } from '@/lib/calendar';
export const dynamic = 'force-dynamic';

export default async function Owner() {
  const { session, mode } = await requireRole('anand', 'karthik', 'viewer', 'auditor');
  const db = await getDb(); const now = new Date();
  const [pf, curve, open, jobs] = await Promise.all([portfolioSummary(db, mode), equityCurve(db, mode), openPositionsLive(db, mode), jobStatus(db, mode)]);
  const closed = await db.query<any>(`SELECT ticker, realised_pnl FROM trades WHERE mode=$1 AND status='closed'`, [mode]);
  const contrib = new Map<string, number>();
  for (const c of closed) contrib.set(c.ticker, (contrib.get(c.ticker) ?? 0) + Number(c.realised_pnl));
  for (const o of open) contrib.set(o.ticker, (contrib.get(o.ticker) ?? 0) + (o.unrealised_pnl ?? 0));
  const ranked = [...contrib.entries()].sort((a, b) => b[1] - a[1]);
  const best = ranked.filter(r => r[1] > 0).slice(0, 3); const worst = ranked.filter(r => r[1] < 0).reverse().slice(0, 3);
  const overdue = open.filter(o => o.deadline_at && new Date(o.deadline_at) < now);
  const rulesOk = (pf.max_exposure_pct ?? 0) <= FIXED_RULES.MAX_STOCK_PCT && (pf.cash ?? 0) >= 0 && overdue.length === 0;
  const fresh = mode === 'demo' || jobs.some(j => j.last_ok && now.getTime() - j.last_ok.getTime() < 15 * 60_000);
  const missingInts = mode === 'live' ? (await integrations(db)).filter(i => !i.on) : [];
  const st = defaultCalendar.state(now);
  const r = pf.total_return_pct;
  const headline = !pf.has_data
    ? 'The pilot has not produced portfolio data yet. Figures appear after the first market-hours snapshot.'
    : `The portfolio is ${r! > 0 ? 'up' : r! < 0 ? 'down' : 'flat'} ${Math.abs(r!).toFixed(2)}% since the pilot began (${r! >= 0 ? '+' : '−'}$${Math.abs(pf.total_pnl!).toLocaleString('en-US', { maximumFractionDigits: 0 })}), the system has completed ${pf.completed_trades} of ${pf.target_trades} trades, and it is ${rulesOk ? 'operating within every rule' : 'OUTSIDE a rule, see below'}.`;
  return (
    <>
      <DemoBanner mode={mode} />
      <><a className="skip" href="#main">Skip to content</a><main className="owner" id="main">
        <div className="topbar"><div><div className="brand">⚓ ANCHORLINE</div><h1>Pilot performance <DemoTag mode={mode} /></h1><div className="sub">For Mr Anand · US market {st.state}{st.session && ` · ${fmtIST(st.session.open)} → ${fmtIST(st.session.close)}`}</div></div><div style={{ fontSize: 13 }}><a href="/tutorial">Tutorial</a>{session.role === 'karthik' && <> · <a href="/ops">← Operations</a></>}{session.role !== 'viewer' && <> · <a href="/logout">Sign out</a></>}</div></div>
        <section className="exec dark" aria-label="Pilot at a glance">
          <p className="eyebrow-d">The one-line answer</p>
          <p className="exec-line">{headline}</p>
          {missingInts.length > 0 && <div className="banner warn">System setup incomplete: {missingInts.map(i => i.label).join(', ')} not yet configured. No trading is possible until it is.</div>}
          <dl className="ledger-metrics">
            <div><dt>Portfolio value</dt><dd><Usd v={pf.equity} d={0} /></dd><dd className="n">started at ${pf.starting_capital.toLocaleString()}</dd></div>
            <div><dt>Profit / loss</dt><dd><Usd v={pf.total_pnl} d={0} signed /></dd><dd className="n">realised + unrealised</dd></div>
            <div><dt>Total return</dt><dd><Pct v={r} /></dd></div>
            <div><dt>Trades completed</dt><dd><span className="num">{pf.completed_trades}</span><span className="of"> of {pf.target_trades}</span></dd><dd className="n">never forced</dd></div>
            <div><dt>Open positions</dt><dd className="num">{pf.open_positions}</dd></div>
          </dl>
        </section>
        <h2>Growth</h2>
        <LineChart title="Portfolio value over the pilot" xLabel="Time (IST)" yLabel="Portfolio value (USD)" points={curve.map(c => ({ x: new Date(c.at), y: Number(c.equity) }))} baseline={{ y: FIXED_RULES.STARTING_CAPITAL, label: 'Starting capital' }} fmt={v => '$' + Math.round(v).toLocaleString()} />
        <div className="grid g2" style={{ marginTop: 14 }}>
          <div><h2>Biggest gains</h2><Table head={['Stock', 'Contribution']} right={[1]} empty="No stock is in profit yet." rows={best.map(([t, v]) => [<b key="a">{t}</b>, <Usd key="b" v={v} signed />])} /></div>
          <div><h2>Biggest losses</h2><Table head={['Stock', 'Contribution']} right={[1]} empty="No stock is at a loss." rows={worst.map(([t, v]) => [<b key="a">{t}</b>, <Usd key="b" v={v} signed />])} /></div>
        </div>
        <h2>Is it staying within its rules?</h2>
        <div className="grid g4">
          <div className="card"><Pill kind={(pf.max_exposure_pct ?? 0) <= 10 ? 'ok' : 'bad'}>{(pf.max_exposure_pct ?? 0) <= 10 ? 'Within limit' : 'BREACH'}</Pill><h3 style={{ marginTop: 8 }}>Single-stock cap</h3><div className="muted">Largest holding {pf.max_exposure_pct != null ? pf.max_exposure_pct.toFixed(1) + '%' : 'n/a'} of the portfolio; limit 10%.</div></div>
          <div className="card"><Pill kind={(pf.cash ?? 0) >= 0 ? 'ok' : 'bad'}>{pf.cash != null ? ((pf.cash ?? 0) >= 0 ? 'Positive' : 'NEGATIVE') : 'No data'}</Pill><h3 style={{ marginTop: 8 }}>Cash</h3><div className="muted">No borrowing. Cash <Usd v={pf.cash} d={0} />.</div></div>
          <div className="card"><Pill kind={overdue.length ? 'bad' : 'ok'}>{overdue.length ? `${overdue.length} overdue` : 'On time'}</Pill><h3 style={{ marginTop: 8 }}>3-day holding limit</h3><div className="muted">{pf.open_positions} open position(s); each is sold automatically before day 3 ends.</div></div>
          <div className="card"><Pill kind={fresh ? 'ok' : 'bad'}>{fresh ? 'Running' : 'Not running'}</Pill><h3 style={{ marginTop: 8 }}>Automation</h3><div className="muted">{mode === 'demo' ? 'Demo replay.' : fresh ? 'Scheduled workflows are completing normally.' : 'No workflow has completed in 15 minutes.'}</div></div>
        </div>
        <p className="muted" style={{ marginTop: 18 }}>Open positions: {pf.open_positions}. Every trade has a written reason and a source link; Karthik sees the full ledger.</p>
      </main></>
    </>
  );
}
